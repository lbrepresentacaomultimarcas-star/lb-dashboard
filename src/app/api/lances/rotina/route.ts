import { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/admin-guard";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { rotinaLances } from "@/lib/server/lances-tabelas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function executar(orgId: string) {
  try {
    const r = await rotinaLances(orgId);
    if (r.erroTabelas) console.error("[lances] tabelas:", r.erroTabelas);
    return Response.json(r);
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    console.error("[lances]", m);
    return Response.json({ ok: false, error: m }, { status: 500 });
  }
}

/** Mesma regra do buscador de leads: sem usuário logado, a empresa vem do ambiente. */
async function orgDoCron(): Promise<string | null> {
  const doAmbiente = process.env.LB_ORG_ID?.trim();
  if (doAmbiente) return doAmbiente;
  const { data } = await supabaseAdmin().from("meta_conexoes").select("org_id").limit(1).maybeSingle();
  return (data as { org_id: string } | null)?.org_id ?? null;
}

/** Todo dia às 8h (cron da Vercel, protegido por CRON_SECRET): antes das 11:30 do lance. */
export async function GET(req: NextRequest) {
  const segredo = process.env.CRON_SECRET?.trim();
  if (!segredo || req.headers.get("authorization") !== `Bearer ${segredo}`) {
    return Response.json({ error: "Não autorizado" }, { status: 401 });
  }
  const orgId = await orgDoCron();
  if (!orgId) return Response.json({ ok: false, error: "Empresa não identificada." }, { status: 500 });
  return executar(orgId);
}

/** Botão "Atualizar agora" do administrador. */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth instanceof Response) return auth;
  return executar(auth.orgId);
}
