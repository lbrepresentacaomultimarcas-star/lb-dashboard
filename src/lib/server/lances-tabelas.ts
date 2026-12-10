import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import { baixar, listarPastaDrive, pdfParaTexto } from "@/lib/server/resultados-drive";
import { grupoDoArquivo, juntarLeituras, lerTabela, type LeituraTabela } from "@/lib/lances-tabela";

/** Pasta pública "Tabelas de Vendas" da administradora (a mesma do módulo Consórcio). */
const PASTA_RAIZ = "1XQ_U1YaWlDlbPE4jWYQ3xWJ3zbpuMo9W";
const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const EM_PARALELO = 8;

export type ResumoTabelas = { mes: string; arquivos: number; lidos: number; alertas: string[] };

/** "AAAA-MM-DD" de hoje em Brasília (o servidor roda em UTC). */
export function hojeBrasilia(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
}

type Arquivo = { id: string; nome: string; grupo: string };
const ehPdfDeGrupo = (f: { nome: string }) => /\.pdf$/i.test(f.nome) && !!grupoDoArquivo(f.nome);
const normais = <T extends { nome: string }>(l: T[]) => l.find((p) => /normais/i.test(p.nome));

/**
 * Acha os PDFs de um mês. A administradora já usou dois formatos de pasta:
 *   2026: "Tabelas de Vendas 2026" / "12 - Dezembro - 2026" / [subpastas por tipo] / PDFs
 *   2027: "Tabelas de Vendas 2027" / "Tabelas Normais" / "01 - Janeiro 2027" / PDFs
 * Lê as "Tabelas Normais" quando existem (as de adesão trazem a mesma assembleia);
 * sem elas, junta todas as subpastas. null = o mês ainda não foi publicado.
 */
async function arquivosDoMes(ano: number, m: number): Promise<Arquivo[] | null> {
  const nomeMes = MESES[m - 1].toLowerCase();
  const raiz = await listarPastaDrive(PASTA_RAIZ);
  const pastaAno = raiz.find((p) => p.nome.includes(`Tabelas de Vendas ${ano}`));
  if (!pastaAno) return null;
  const doAno = await listarPastaDrive(pastaAno.id);

  let pastaMes = doAno.find((p) => p.nome.toLowerCase().includes(nomeMes));
  if (!pastaMes) {
    const tipo = normais(doAno);
    const tipos = tipo ? [tipo] : doAno.filter((p) => !ehPdfDeGrupo(p));
    for (const t of tipos) {
      pastaMes = (await listarPastaDrive(t.id)).find((p) => p.nome.toLowerCase().includes(nomeMes));
      if (pastaMes) break;
    }
  }
  if (!pastaMes) return null;

  const conteudo = await listarPastaDrive(pastaMes.id);
  let arquivos = conteudo.filter(ehPdfDeGrupo);
  const subpastas = conteudo.filter((p) => !ehPdfDeGrupo(p));
  if (subpastas.length) {
    const preferida = normais(subpastas);
    for (const sp of preferida ? [preferida] : subpastas) arquivos = arquivos.concat((await listarPastaDrive(sp.id)).filter(ehPdfDeGrupo));
  }
  return arquivos.map((a) => ({ ...a, grupo: grupoDoArquivo(a.nome)! }));
}

/** Baixa e lê os PDFs de um mês: grupo → leituras + link do PDF. */
export async function lerMes(
  mes: string,
  soGrupos?: Set<string>,
  pular?: Set<string>,
): Promise<Map<string, { leitura: LeituraTabela; pdf: string }> | null> {
  const [ano, m] = mes.split("-").map(Number);
  const todos = await arquivosDoMes(ano, m);
  if (!todos) return null;
  const fila = todos.filter((a) => (!soGrupos || soGrupos.has(a.grupo)) && !pular?.has(a.grupo));
  const porGrupo = new Map<string, { leituras: LeituraTabela[]; pdf: string }>();
  const trabalhar = async () => {
    for (let f = fila.shift(); f; f = fila.shift()) {
      let leitura: LeituraTabela;
      try {
        const { buf } = await baixar(`https://drive.google.com/uc?export=download&id=${f.id}`);
        leitura =
          buf.subarray(0, 4).toString("latin1") === "%PDF"
            ? lerTabela((await pdfParaTexto(buf, [])).texto, mes)
            : { ok: false, motivo: "O arquivo baixado não é um PDF." };
      } catch {
        leitura = { ok: false, motivo: "Não consegui baixar ou abrir o PDF." };
      }
      const g = porGrupo.get(f.grupo) ?? { leituras: [], pdf: `https://drive.google.com/file/d/${f.id}/view` };
      g.leituras.push(leitura);
      porGrupo.set(f.grupo, g);
    }
  };
  await Promise.all(Array.from({ length: EM_PARALELO }, trabalhar));
  return new Map([...porGrupo].map(([g, x]) => [g, { leitura: juntarLeituras(x.leituras), pdf: x.pdf }]));
}

const proximoMes = (mes: string) => {
  const [a, m] = mes.split("-").map(Number);
  return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, "0")}`;
};

/**
 * Próxima assembleia de cada grupo: a mais cedo, de hoje em diante, entre o
 * mês atual e o seguinte (quem já teve a de dezembro passa a mostrar a de
 * janeiro). Puro: dá para testar sem banco.
 */
export function escolherDatas(
  atual: Map<string, { leitura: LeituraTabela; pdf: string }> | null,
  seguinte: Map<string, { leitura: LeituraTabela; pdf: string }> | null,
  hoje: string,
): Map<string, { data: string | null; pdf: string; motivo: string | null }> {
  const out = new Map<string, { data: string | null; pdf: string; motivo: string | null }>();
  for (const g of new Set([...(atual?.keys() ?? []), ...(seguinte?.keys() ?? [])])) {
    const a = atual?.get(g);
    const s = seguinte?.get(g);
    const candidatas = [a, s].filter((x) => x?.leitura.ok && x.leitura.data >= hoje) as { leitura: { ok: true; data: string }; pdf: string }[];
    candidatas.sort((x, y) => x.leitura.data.localeCompare(y.leitura.data));
    if (candidatas[0]) out.set(g, { data: candidatas[0].leitura.data, pdf: candidatas[0].pdf, motivo: null });
    else {
      const ruim = [a, s].find((x) => x && !x.leitura.ok);
      out.set(g, { data: null, pdf: (s ?? a)!.pdf, motivo: ruim && !ruim.leitura.ok ? ruim.leitura.motivo : null });
    }
  }
  return out;
}

/** Lê os PDFs do mês atual e do seguinte e grava a próxima assembleia de cada grupo. */
export async function sincronizarAssembleias(orgId: string, mes: string): Promise<ResumoTabelas> {
  const seguinteMes = proximoMes(mes);
  const hoje = hojeBrasilia();
  const db = supabaseAdmin();
  const { data: atuais, error: e0 } = await db.from("lance_assembleias").select("grupo, data, fonte").eq("org_id", orgId);
  if (e0) throw new Error(e0.message);
  const antes = new Map((atuais ?? []).map((x) => [x.grupo as string, x as { grupo: string; data: string | null; fonte: string }]));

  // Cabe no tempo da rotina lendo ~1 PDF por grupo:
  //  - grupo cuja assembleia deste mês JÁ PASSOU (data gravada < hoje) → só o mês seguinte;
  //  - os demais → o mês atual, e o seguinte só se ali não houver data de hoje em diante.
  const jaPassou = new Set([...antes].filter(([, x]) => x.data && x.data < hoje && x.data.slice(0, 7) <= mes).map(([g]) => g));
  const atual = await lerMes(mes, undefined, jaPassou);
  const semFutura = new Set([...(atual ?? new Map())].filter(([, x]) => !(x.leitura.ok && x.leitura.data >= hoje)).map(([g]) => g));
  const paraSeguinte = new Set([...jaPassou, ...semFutura]);
  const seguinte = !atual || paraSeguinte.size ? await lerMes(seguinteMes, atual ? paraSeguinte : undefined) : null;
  if (!atual && !seguinte) throw new Error(`Tabelas de ${mes} e ${seguinteMes} não encontradas no Drive.`);
  const total = (atual?.size ?? 0) + (seguinte?.size ?? 0);

  const alertas: string[] = [];
  const linhas = [...escolherDatas(atual, seguinte, hoje)].map(([grupo, l]) => {
    const a = antes.get(grupo);
    // data informada à mão continua valendo até passar
    const manualVale = a?.fonte === "manual" && !!a.data && a.data >= hoje;
    // sem data futura nas tabelas: mantém a que existe (a leitura ruim não apaga nada)
    const futuraAntes = a?.data && a.data >= hoje ? a.data : null;
    const semData = !l.data && !futuraAntes;
    if (l.motivo && semData) alertas.push(`${grupo}: ${l.motivo}`);
    return {
      org_id: orgId,
      grupo,
      data: manualVale ? a!.data : (l.data ?? futuraAntes ?? a?.data ?? null),
      fonte: manualVale ? "manual" : "tabela",
      pdf_url: l.pdf,
      alerta: manualVale && l.data && a?.data !== l.data
        ? `A tabela oficial mostra ${l.data.split("-").reverse().join("/")}.`
        : l.motivo && semData ? l.motivo : null,
      lido_em: new Date().toISOString(),
    };
  });
  if (linhas.length) {
    const { error } = await db.from("lance_assembleias").upsert(linhas, { onConflict: "org_id,grupo" });
    if (error) throw new Error(error.message);
  }
  return { mes: `${mes} e ${seguinteMes}`, arquivos: total, lidos: linhas.length - alertas.length, alertas };
}

/** Uma vez por dia, no sino dos administradores: as datas não foram atualizadas. */
async function avisarFalhaTabelas(orgId: string, motivo: string) {
  const db = supabaseAdmin();
  const tipo = `lance_tabelas_${hojeBrasilia().replaceAll("-", "")}`;
  const { data: admins } = await db.from("profiles").select("id, vendedor_id, papel, ativo").eq("papel", "admin");
  const alvo = ((admins ?? []) as { id: string; vendedor_id: string | null; ativo: boolean | null }[])
    .filter((p) => (p.vendedor_id ?? p.id) === orgId && p.ativo !== false);
  if (!alvo.length) return;
  const { data: ja } = await db.from("notificacoes").select("user_id").eq("tipo", tipo);
  const jaTem = new Set(((ja ?? []) as { user_id: string }[]).map((x) => x.user_id));
  const novos = alvo.filter((p) => !jaTem.has(p.id)).map((p) => ({
    org_id: orgId, user_id: p.id, tipo, entidade: "lance", link: "/lances",
    titulo: "Não consegui ler as tabelas de lance hoje",
    mensagem: `${motivo}\nAs datas de assembleia ficaram como estavam. Confira em Lances e Assembleias.`,
  }));
  if (novos.length) await db.from("notificacoes").insert(novos);
}

/** Rotina do dia: datas → carteira → avisos. Uma falha nas tabelas não impede os avisos. */
export async function rotinaLances(orgId: string) {
  const db = supabaseAdmin();
  const mes = hojeBrasilia().slice(0, 7);
  let tabelas: ResumoTabelas | null = null;
  let erroTabelas: string | null = null;
  try {
    tabelas = await sincronizarAssembleias(orgId, mes);
  } catch (e) {
    erroTabelas = e instanceof Error ? e.message : String(e);
  }
  if (erroTabelas) await avisarFalhaTabelas(orgId, erroTabelas).catch(() => undefined);
  const { data: carteira, error: e1 } = await db.rpc("lb_lance_montar", { p_org: orgId });
  if (e1) throw new Error(e1.message);
  const { data: avisos, error: e2 } = await db.rpc("lb_lance_avisar", { p_org: orgId });
  if (e2) throw new Error(e2.message);
  return { ok: !erroTabelas, tabelas, erroTabelas, carteira: Number(carteira ?? 0), avisos: Number(avisos ?? 0) };
}
