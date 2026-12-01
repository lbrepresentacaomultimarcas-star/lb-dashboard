"use client";

import { useEffect, useMemo, useState } from "react";
import { useVendas } from "./store";
import { totalFaturado, vendasNoPeriodo } from "./selectors";
import { useCicloProducao } from "./use-ciclo";
import { eventosApi, placar, type EventoDestaque } from "./eventos";

/**
 * O evento em destaque e o placar dele. Fonte ÚNICA: o card do Dashboard e a
 * barra de meta do Ranking leem daqui, então mostram sempre o mesmo número.
 *
 * Usa `useVendas` (empresa inteira) e o período do EVENTO, não o ciclo do mês:
 * uma campanha pode atravessar a virada e o placar continua contando.
 *
 * `estado` separa "não há evento" de "não deu para saber" (rede/banco): no
 * segundo caso ninguém deve trocar a meta do evento por outra.
 */
export function useEventoDestaque() {
  const vendas = useVendas();
  const { config, feriados } = useCicloProducao();
  const [evento, setEvento] = useState<EventoDestaque | null>(null);
  const [estado, setEstado] = useState<"carregando" | "pronto" | "erro">("carregando");

  useEffect(() => {
    let vivo = true;
    eventosApi
      .emDestaque()
      .then((e) => {
        if (!vivo) return;
        setEvento(e);
        setEstado("pronto");
      })
      .catch(() => vivo && setEstado("erro"));
    return () => {
      vivo = false;
    };
  }, []);

  const dados = useMemo(() => {
    if (!evento) return null;
    const doPeriodo = vendasNoPeriodo(
      vendas,
      {
        from: new Date(`${evento.inicio}T00:00:00`),
        to: new Date(`${evento.fim}T23:59:59`),
        // "personalizado" e SEM cicloKey de propósito: assim o filtro usa o
        // intervalo de datas do evento, não a bucketização por ciclo.
        preset: "personalizado",
      },
      config,
      feriados,
    );
    return placar(evento.metaLb, totalFaturado(doPeriodo));
  }, [evento, vendas, config, feriados]);

  return { evento, dados, estado };
}
