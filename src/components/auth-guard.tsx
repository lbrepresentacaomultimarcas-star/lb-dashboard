"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useCarga, useReady, useSession } from "@/lib/store";
import { SentinelaAcesso } from "@/components/sentinela-acesso";

/** A partir daqui, a tela de carregamento oferece "Tentar de novo". */
const DEMORANDO_MS = 15_000;

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const session = useSession();
  const ready = useReady();
  const router = useRouter();

  useEffect(() => {
    if (ready && !session) router.replace("/login");
  }, [ready, session, router]);

  if (!ready || !session) return <Carregando />;
  return (
    <>
      {/* vigia o bloqueio numa aba que já estava aberta */}
      <SentinelaAcesso />
      {children}
    </>
  );
}

/**
 * "Carregando…" que mostra que está andando — e que nunca deixa a pessoa
 * sem saída: passou de 15 segundos, aparece o botão para tentar de novo.
 */
function Carregando() {
  const carga = useCarga();
  const [demorando, setDemorando] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDemorando(true), DEMORANDO_MS);
    return () => clearTimeout(t);
  }, []);

  const pct = carga && carga.total > 0 ? Math.round((carga.feitas / carga.total) * 100) : null;

  return (
    <div className="flex h-screen flex-col items-center justify-center gap-3 p-6 text-center text-[var(--color-text-dim)]">
      <p>Carregando…</p>
      {pct !== null && (
        <div className="w-56" aria-label={`Carregando dados: ${carga!.feitas} de ${carga!.total}`}>
          <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-[var(--color-brand)] transition-[width] duration-300"
              style={{ width: `${Math.max(pct, 4)}%` }}
            />
          </div>
          <p className="mt-2 text-xs">
            {carga!.feitas} de {carga!.total}
          </p>
        </div>
      )}
      {demorando && (
        <div className="mt-2 max-w-xs text-sm">
          <p>Está demorando mais que o normal. Pode ser a internet.</p>
          <button
            onClick={() => location.reload()}
            className="mt-3 rounded-lg bg-[var(--color-brand)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--color-brand-hover)]"
          >
            Tentar de novo
          </button>
        </div>
      )}
    </div>
  );
}
