"use client";

/*
 * A JANELA QUE COBRA O RESULTADO.
 *
 * Passou 1 hora do horário marcado e o consultor não disse o que aconteceu?
 * Ao abrir o CRM aparece esta janela, e ela só sai depois de registrar
 * (compareceu, não compareceu, remarcou ou cancelou + o que o cliente falou).
 * Só vale para os agendamentos da própria pessoa; o admin "entrando como
 * consultor" não é cobrado. Se o banco falhar, dá para adiar 15 minutos —
 * um erro nosso nunca prende ninguém fora do CRM.
 */
import { useState } from "react";
import { createPortal } from "react-dom";
import { ClipboardCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useCobrarAgora, useManterAgenda, useMeusDevendo } from "@/lib/agenda-api";
import { FormResultado } from "./modais";

export function CobrarResultado() {
  useManterAgenda();
  const devendo = useMeusDevendo();
  const cobrar = useCobrarAgora();
  const [adiadoAte, setAdiadoAte] = useState(0);
  const [falhou, setFalhou] = useState(false);
  const [agora, setAgora] = useState(0);
  if (!cobrar || devendo.length === 0 || typeof document === "undefined") return null;
  if (adiadoAte && agora < adiadoAte) return null;
  const a = devendo[0];
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md" role="dialog" aria-modal aria-label="Resultado pendente">
      <div className="lb-scroll max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border-2 border-[var(--color-danger)] bg-[var(--color-surface)] p-5 shadow-2xl">
        <div className="mb-4 flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-white" style={{ background: "var(--color-danger)" }}>
            <ClipboardCheck className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-lg font-bold">Como foi o atendimento?</h2>
            <p className="text-xs text-[var(--color-text-dim)]">
              {devendo.length === 1
                ? "Registre o resultado para continuar usando o CRM."
                : `Você tem ${devendo.length} atendimentos sem resultado. Registre um por vez para continuar.`}
            </p>
          </div>
        </div>
          <FormResultado
            key={a.id}
            a={a}
            onFeito={() => setFalhou(false)}
            onErro={() => setFalhou(true)}
            extra={
              falhou ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    const t = Date.now();
                    setAgora(t);
                    setAdiadoAte(t + 15 * 60_000);
                    setTimeout(() => setAgora(Date.now()), 15 * 60_000 + 1000);
                  }}
                >
                  Tentar em 15 min
                </Button>
              ) : null
            }
          />
      </div>
    </div>,
    document.body,
  );
}
