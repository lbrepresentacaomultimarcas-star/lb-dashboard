"use client";

/**
 * O "DEDO-DURO" DE ERROS.
 *
 * Quando algo dá errado na tela de um colaborador (carregamento travado, banco
 * sem responder, erro de código), isto manda um registro curto para
 * `/api/erros`. O admin vê tudo em Administrativo → Erros do sistema: quem,
 * em qual tela, quando e qual erro. Sem depender de print.
 *
 * Nunca atrapalha quem está usando: não lança, não espera resposta, não
 * mostra nada. E não inunda: o mesmo erro só é enviado uma vez por minuto, e
 * cada aba envia no máximo 30 registros.
 */

export type TipoErro = "codigo" | "rede" | "carga" | "lentidao" | "tela";

const LIMITE_POR_ABA = 30;
const JANELA_REPETIDO_MS = 60_000;

let enviados = 0;
const ultimoEnvio = new Map<string, number>();

/** Barulho que não é do CRM (extensões do navegador, avisos inofensivos). */
function ehBarulho(mensagem: string, detalhe?: string): boolean {
  const tudo = `${mensagem} ${detalhe ?? ""}`;
  return (
    /ResizeObserver loop/i.test(tudo) ||
    /chrome-extension:|moz-extension:|safari-extension:/i.test(tudo) ||
    /^Script error\.?$/i.test(mensagem.trim())
  );
}

const corta = (s: string | undefined, n: number) => (s ? s.slice(0, n) : undefined);

export function reportarErro(erro: {
  tipo: TipoErro;
  mensagem: string;
  detalhe?: string;
}): void {
  try {
    if (typeof window === "undefined") return;
    const mensagem = (erro.mensagem || "sem mensagem").trim();
    if (ehBarulho(mensagem, erro.detalhe)) return;
    if (enviados >= LIMITE_POR_ABA) return;

    const chave = `${erro.tipo}|${mensagem}`;
    const agora = Date.now();
    const antes = ultimoEnvio.get(chave);
    if (antes && agora - antes < JANELA_REPETIDO_MS) return;
    ultimoEnvio.set(chave, agora);
    enviados++;

    const corpo = JSON.stringify({
      tipo: erro.tipo,
      mensagem: corta(mensagem, 500),
      detalhe: corta(erro.detalhe, 2000),
      tela: corta(location.pathname, 200),
      navegador: corta(navigator.userAgent, 300),
      online: navigator.onLine,
    });

    // `fetch` direto (não o do Supabase) e `keepalive`: chega mesmo se a
    // pessoa fechar a aba logo em seguida.
    void window
      .fetch("/api/erros", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: corpo,
        keepalive: true,
      })
      .catch(() => {
        /* sem internet: não há o que fazer, e não pode virar outro erro */
      });
  } catch {
    /* o dedo-duro nunca pode derrubar a tela */
  }
}

let vigiaInstalada = false;

/** Erros de código que ninguém tratou: viram registro. Instala uma vez só. */
export function instalarVigiaErros(): void {
  if (vigiaInstalada || typeof window === "undefined") return;
  vigiaInstalada = true;

  window.addEventListener("error", (ev) => {
    const e = ev.error as Error | undefined;
    reportarErro({
      tipo: "codigo",
      mensagem: e?.message || ev.message || "Erro de código",
      detalhe: e?.stack || (ev.filename ? `${ev.filename}:${ev.lineno}:${ev.colno}` : undefined),
    });
  });

  window.addEventListener("unhandledrejection", (ev) => {
    const r = ev.reason as unknown;
    const e = r instanceof Error ? r : null;
    reportarErro({
      tipo: "codigo",
      mensagem: e?.message || (typeof r === "string" ? r : "Promessa rejeitada sem tratamento"),
      detalhe: e?.stack,
    });
  });
}
