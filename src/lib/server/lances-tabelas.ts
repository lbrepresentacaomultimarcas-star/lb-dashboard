import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import { baixar, listarPastaDrive, pdfParaTexto } from "@/lib/server/resultados-drive";
import { grupoDoArquivo, juntarLeituras, lerTabela, type LeituraTabela } from "@/lib/lances-tabela";

/** Pasta pública "Tabelas de Vendas" da administradora (a mesma do módulo Consórcio). */
const PASTA_RAIZ = "1XQ_U1YaWlDlbPE4jWYQ3xWJ3zbpuMo9W";
const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const EM_PARALELO = 6;

export type ResumoTabelas = { mes: string; arquivos: number; lidos: number; alertas: string[] };

/** "AAAA-MM-DD" de hoje em Brasília (o servidor roda em UTC). */
export function hojeBrasilia(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
}

/** Lê os PDFs do mês e grava a próxima assembleia de cada grupo. */
export async function sincronizarAssembleias(orgId: string, mes: string): Promise<ResumoTabelas> {
  const [ano, m] = mes.split("-").map(Number);
  const raiz = await listarPastaDrive(PASTA_RAIZ);
  const pastaAno = raiz.find((p) => p.nome.includes(`Tabelas de Vendas ${ano}`));
  if (!pastaAno) throw new Error(`Pasta de tabelas de ${ano} não encontrada.`);
  const pastaMes = (await listarPastaDrive(pastaAno.id)).find((p) => p.nome.toLowerCase().includes(MESES[m - 1].toLowerCase()));
  if (!pastaMes) throw new Error(`Tabelas de ${MESES[m - 1]}/${ano} ainda não publicadas.`);

  const fila = (await listarPastaDrive(pastaMes.id)).flatMap((f) => {
    const grupo = grupoDoArquivo(f.nome);
    return grupo ? [{ ...f, grupo }] : [];
  });
  const total = fila.length;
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

  const db = supabaseAdmin();
  const { data: atuais, error: e0 } = await db.from("lance_assembleias").select("grupo, data, fonte").eq("org_id", orgId);
  if (e0) throw new Error(e0.message);
  const antes = new Map((atuais ?? []).map((x) => [x.grupo as string, x as { grupo: string; data: string | null; fonte: string }]));
  const hoje = hojeBrasilia();
  const alertas: string[] = [];
  const linhas = [...porGrupo].map(([grupo, g]) => {
    const l = juntarLeituras(g.leituras);
    const a = antes.get(grupo);
    // data informada à mão continua valendo até passar
    const manualVale = a?.fonte === "manual" && !!a.data && a.data >= hoje;
    if (!l.ok) alertas.push(`${grupo}: ${l.motivo}`);
    return {
      org_id: orgId,
      grupo,
      // leitura ruim não apaga a data que já estava certa
      data: manualVale || !l.ok ? (a?.data ?? null) : l.data,
      fonte: manualVale ? "manual" : "tabela",
      pdf_url: g.pdf,
      alerta: l.ok ? (manualVale && a?.data !== l.data ? `A tabela oficial mostra ${l.data.split("-").reverse().join("/")}.` : null) : l.motivo,
      lido_em: new Date().toISOString(),
    };
  });
  if (linhas.length) {
    const { error } = await db.from("lance_assembleias").upsert(linhas, { onConflict: "org_id,grupo" });
    if (error) throw new Error(error.message);
  }
  return { mes, arquivos: total, lidos: linhas.length - alertas.length, alertas };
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
  const { data: carteira, error: e1 } = await db.rpc("lb_lance_montar", { p_org: orgId });
  if (e1) throw new Error(e1.message);
  const { data: avisos, error: e2 } = await db.rpc("lb_lance_avisar", { p_org: orgId });
  if (e2) throw new Error(e2.message);
  return { ok: !erroTabelas, tabelas, erroTabelas, carteira: Number(carteira ?? 0), avisos: Number(avisos ?? 0) };
}
