import { requireAdmin } from "@/lib/admin-guard";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Erros dos colaboradores (últimos N dias), só para o admin da empresa. */
export async function GET(req: Request) {
  const guard = await requireAdmin(req);
  if (guard instanceof Response) return guard;

  const dias = Math.min(Math.max(Number(new URL(req.url).searchParams.get("dias")) || 7, 1), 90);
  const desde = new Date(Date.now() - dias * 86_400_000).toISOString();

  const { data, error } = await supabaseAdmin()
    .from("erros_app")
    .select("id, criado_em, profile_id, nome, papel, tipo, mensagem, detalhe, tela, navegador, online")
    .eq("org_id", guard.orgId)
    .gte("criado_em", desde)
    .order("criado_em", { ascending: false })
    .limit(500);

  if (error) {
    // 42P01 = tabela não existe: a migração ainda não foi rodada.
    const semTabela = (error as { code?: string }).code === "42P01" || /erros_app/.test(error.message);
    return Response.json(
      { erros: [], semTabela, error: semTabela ? undefined : error.message },
      { status: semTabela ? 200 : 500 },
    );
  }
  return Response.json({ erros: data ?? [] });
}
