"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

/**
 * ERROS DO SISTEMA — o que deu errado na tela de cada colaborador.
 *
 * Alimentado pelo "dedo-duro" (`lib/erros-cliente.ts`). Serve para responder
 * "fulano disse que travou" sem precisar de print: quem, quando, em qual tela
 * e qual erro.
 */

type ErroApp = {
  id: number;
  criado_em: string;
  profile_id: string | null;
  nome: string | null;
  papel: string | null;
  tipo: "codigo" | "rede" | "carga" | "lentidao" | "tela";
  mensagem: string;
  detalhe: string | null;
  tela: string | null;
  navegador: string | null;
  online: boolean | null;
};

const TIPO: Record<ErroApp["tipo"], { rotulo: string; explica: string; cor: string }> = {
  carga: { rotulo: "Não carregou", explica: "Parte dos dados não chegou ao abrir o CRM", cor: "bg-red-500/15 text-red-300" },
  lentidao: { rotulo: "Lento", explica: "O CRM demorou mais de 15s para abrir", cor: "bg-amber-500/15 text-amber-300" },
  rede: { rotulo: "Conexão", explica: "O banco não respondeu ou a internet caiu", cor: "bg-orange-500/15 text-orange-300" },
  tela: { rotulo: "Tela quebrou", explica: "Apareceu a tela de \"Algo deu errado\"", cor: "bg-red-500/15 text-red-300" },
  codigo: { rotulo: "Erro interno", explica: "Erro no código do sistema", cor: "bg-violet-500/15 text-violet-300" },
};

const PERIODOS = [
  { dias: 1, rotulo: "Hoje" },
  { dias: 7, rotulo: "7 dias" },
  { dias: 30, rotulo: "30 dias" },
];

function quando(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** "Chrome no Android" em vez do user-agent inteiro. */
function aparelho(ua: string | null): string {
  if (!ua) return "—";
  const so = /Android/i.test(ua) ? "Android" : /iPhone|iPad/i.test(ua) ? "iPhone" : /Windows/i.test(ua) ? "Windows" : /Mac OS/i.test(ua) ? "Mac" : "outro";
  const nav = /Edg\//.test(ua) ? "Edge" : /SamsungBrowser/.test(ua) ? "Samsung" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /Firefox\//.test(ua) ? "Firefox" : "navegador";
  return `${nav} · ${so}`;
}

export default function ErrosDoSistemaPage() {
  const [dias, setDias] = useState(7);
  const [erros, setErros] = useState<ErroApp[] | null>(null);
  const [semTabela, setSemTabela] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);
  const [aberto, setAberto] = useState<number | null>(null);
  const [pessoa, setPessoa] = useState<string | null>(null);

  const [versao, setVersao] = useState(0);
  const carregar = useCallback(() => setVersao((v) => v + 1), []);

  useEffect(() => {
    let vivo = true;
    fetch(`/api/admin/erros?dias=${dias}`, { cache: "no-store" })
      .then(async (res) => {
        const j = (await res.json()) as { erros?: ErroApp[]; semTabela?: boolean; error?: string };
        if (!res.ok) throw new Error(j.error || `Erro ${res.status}`);
        if (!vivo) return;
        setFalha(null);
        setSemTabela(!!j.semTabela);
        setErros(j.erros ?? []);
      })
      .catch((e: unknown) => {
        if (!vivo) return;
        setFalha(e instanceof Error ? e.message : String(e));
        setErros([]);
      });
    return () => {
      vivo = false;
    };
  }, [dias, versao]);

  const porPessoa = useMemo(() => {
    const m = new Map<string, { nome: string; total: number; ultimo: string }>();
    for (const e of erros ?? []) {
      const k = e.profile_id ?? "?";
      const atual = m.get(k);
      if (atual) atual.total++;
      else m.set(k, { nome: e.nome ?? "Sem nome", total: 1, ultimo: e.criado_em });
    }
    return [...m.entries()].sort((a, b) => b[1].total - a[1].total);
  }, [erros]);

  const lista = useMemo(
    () => (erros ?? []).filter((e) => !pessoa || e.profile_id === pessoa),
    [erros, pessoa],
  );

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Erros do sistema</h1>
          <p className="text-sm text-[var(--color-text-dim)]">
            O que deu errado na tela de cada colaborador: quem, quando e onde.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {PERIODOS.map((p) => (
            <button
              key={p.dias}
              onClick={() => setDias(p.dias)}
              className={`rounded-lg px-3 py-1.5 text-sm ${
                dias === p.dias
                  ? "bg-[var(--color-brand)] text-white"
                  : "border border-[var(--color-border)] text-[var(--color-text-dim)] hover:bg-white/5"
              }`}
            >
              {p.rotulo}
            </button>
          ))}
          <Button onClick={carregar} aria-label="Atualizar">
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {semTabela && (
        <Card className="border-amber-500/40">
          <p className="text-sm">
            <AlertTriangle className="mr-1 inline h-4 w-4 text-amber-400" />
            Falta um passo: rodar <code>supabase/migration-erros-app.sql</code> no Supabase. Até lá, os
            erros não ficam guardados.
          </p>
        </Card>
      )}
      {falha && (
        <Card className="border-red-500/40">
          <p className="text-sm">Não consegui carregar a lista: {falha}</p>
        </Card>
      )}

      {erros === null ? (
        <p className="text-sm text-[var(--color-text-dim)]">Carregando…</p>
      ) : erros.length === 0 && !semTabela && !falha ? (
        <Card>
          <p className="text-sm">Nenhum erro no período. 🎉</p>
        </Card>
      ) : (
        erros.length > 0 && (
          <>
            <Card>
              <CardTitle>Quem teve problema</CardTitle>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  onClick={() => setPessoa(null)}
                  className={`rounded-full px-3 py-1 text-xs ${!pessoa ? "bg-white/15" : "bg-white/5 hover:bg-white/10"}`}
                >
                  Todos ({erros.length})
                </button>
                {porPessoa.map(([id, p]) => (
                  <button
                    key={id}
                    onClick={() => setPessoa(pessoa === id ? null : id)}
                    className={`rounded-full px-3 py-1 text-xs ${pessoa === id ? "bg-white/15" : "bg-white/5 hover:bg-white/10"}`}
                  >
                    {p.nome} ({p.total})
                  </button>
                ))}
              </div>
            </Card>

            <Card className="p-0">
              <ul className="divide-y divide-[var(--color-border)]">
                {lista.map((e) => {
                  const t = TIPO[e.tipo] ?? TIPO.codigo;
                  return (
                    <li key={e.id}>
                      <button
                        onClick={() => setAberto(aberto === e.id ? null : e.id)}
                        className="flex w-full flex-wrap items-start gap-x-3 gap-y-1 px-4 py-3 text-left hover:bg-white/5"
                      >
                        <span className="w-24 shrink-0 text-xs tabular-nums text-[var(--color-text-dim)]">
                          {quando(e.criado_em)}
                        </span>
                        <span className={`shrink-0 rounded px-2 py-0.5 text-xs font-medium ${t.cor}`} title={t.explica}>
                          {t.rotulo}
                        </span>
                        <span className="shrink-0 text-sm font-medium">{e.nome ?? "Sem nome"}</span>
                        <span className="shrink-0 text-xs text-[var(--color-text-dim)]">em {e.tela ?? "—"}</span>
                        <span className="w-full break-words text-sm text-[var(--color-text-dim)] sm:w-auto sm:flex-1">
                          {e.mensagem}
                        </span>
                      </button>
                      {aberto === e.id && (
                        <div className="space-y-1 px-4 pb-4 text-xs text-[var(--color-text-dim)]">
                          <p>{t.explica}.</p>
                          <p>
                            Aparelho: {aparelho(e.navegador)} · Cargo: {e.papel ?? "—"} · Internet:{" "}
                            {e.online === false ? "desconectada" : "conectada"}
                          </p>
                          {e.detalhe && (
                            <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-black/30 p-2 font-mono">
                              {e.detalhe}
                            </pre>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Card>
          </>
        )
      )}
    </div>
  );
}
