import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { clientIdFromRequest, rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Recebe os registros do "dedo-duro" (`lib/erros-cliente.ts`).
 *
 * Só aceita quem está logado: é para saber QUEM teve o problema, e evita que
 * qualquer um de fora encha a tabela. Responde sempre 204 — quem envia não
 * espera resposta, e um erro aqui não pode virar outro erro na tela.
 *
 * Sem a tabela `erros_app` (migração ainda não rodada), descarta em silêncio.
 */
const TIPOS = new Set(["codigo", "rede", "carga", "lentidao", "tela"]);
const DIAS_GUARDADOS = 90;
const nada = () => new Response(null, { status: 204 });

const texto = (v: unknown, max: number): string | null =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;

export async function POST(req: Request) {
  try {
    const rl = rateLimit(`erros:${clientIdFromRequest(req)}`, { capacity: 30, refillPerSec: 0.5 });
    if (!rl.ok) return nada();

    const bruto = await req.text();
    if (bruto.length > 8_000) return nada();
    const corpo = JSON.parse(bruto) as Record<string, unknown>;

    const tipo = texto(corpo.tipo, 20);
    const mensagem = texto(corpo.mensagem, 500);
    if (!tipo || !TIPOS.has(tipo) || !mensagem) return nada();

    const sb = await supabaseServer();
    const { data } = await sb.auth.getUser();
    const user = data?.user;
    if (!user) return nada();

    const admin = supabaseAdmin();
    const { data: perfil } = await admin
      .from("profiles")
      .select("nome, papel, vendedor_id, email")
      .eq("id", user.id)
      .maybeSingle();

    await admin.from("erros_app").insert({
      org_id: perfil?.vendedor_id ?? user.id,
      profile_id: user.id,
      nome: perfil?.nome ?? perfil?.email ?? user.email ?? null,
      papel: perfil?.papel ?? null,
      tipo,
      mensagem,
      detalhe: texto(corpo.detalhe, 2000),
      tela: texto(corpo.tela, 200),
      navegador: texto(corpo.navegador, 300),
      online: typeof corpo.online === "boolean" ? corpo.online : null,
    });

    // Faxina de vez em quando: o que passou de 90 dias sai.
    if (Math.random() < 0.02) {
      const limite = new Date(Date.now() - DIAS_GUARDADOS * 86_400_000).toISOString();
      await admin.from("erros_app").delete().lt("criado_em", limite);
    }
  } catch (e) {
    console.error("[erros] não deu para registrar:", e);
  }
  return nada();
}
