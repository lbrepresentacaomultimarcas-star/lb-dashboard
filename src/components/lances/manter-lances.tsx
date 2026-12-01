"use client";

import { useEffect } from "react";
import { useSession } from "@/lib/store";
import { temPermissao } from "@/lib/permissions";
import { supabaseEnabled } from "@/lib/supabase/client";
import { agoraBrasilia } from "@/lib/lances";
import { lembretesLance, recarregarLances, rodarRotina, useManterLances } from "@/lib/lances-api";

/**
 * Ao abrir o CRM: mantém a lista de lances viva e cria os avisos do dia.
 * É a reserva da rotina das 8h — se ela falhar, o 1º administrador que abrir o
 * sistema no dia relê as tabelas. O banco não repete aviso.
 */
export function ManterLances() {
  useManterLances();
  const session = useSession();
  const id = session?.id;
  const admin = temPermissao(session, "admin");
  useEffect(() => {
    if (!id || !supabaseEnabled) return;
    const chave = `lb:lances_dia:${id}:${agoraBrasilia().dia}`;
    try {
      if (localStorage.getItem(chave)) return;
    } catch {
      /* sem armazenamento: roda de novo, o banco não duplica */
    }
    const t = setTimeout(async () => {
      try {
        if (admin) await rodarRotina();
        await lembretesLance();
        localStorage.setItem(chave, "1");
        await recarregarLances(id);
      } catch {
        /* tenta de novo na próxima abertura */
      }
    }, 6000);
    return () => clearTimeout(t);
  }, [id, admin]);
  return null;
}
