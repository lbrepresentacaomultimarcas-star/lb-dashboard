/**
 * Leitura da TABELA DE VENDAS oficial (um PDF por grupo). Regras puras.
 *
 * O PDF traz três datas do mês: limite de envio, vencimento e PRÓXIMA
 * ASSEMBLEIA. A extração de texto embaralha as linhas (o rótulo de uma cai ao
 * lado do valor da outra), então a data não é lida pelo rótulo e sim pela
 * ordem: a assembleia é sempre a última das três. Só vale quando há exatamente
 * três datas e a última cai no mês da pasta. Qualquer outra coisa vira alerta
 * para o admin conferir — nunca um palpite.
 */

export type LeituraTabela =
  | { ok: true; data: string }
  | { ok: false; motivo: string };

export function grupoNormal(g: string | null | undefined): string {
  return (g ?? "").replace(/\D/g, "").replace(/^0+/, "");
}

/** "2061_AdesaoParcelada_IMV.pdf" → "2061". */
export function grupoDoArquivo(nome: string): string | null {
  const m = /^(\d+)_(?:.*_)?(?:IMV|AUT|MOT|CAM|SRV)\.pdf$/i.exec(nome.trim());
  return m ? grupoNormal(m[1]) : null;
}

/** `mes` = "AAAA-MM" da pasta de onde veio o PDF. */
export function lerTabela(texto: string, mes: string): LeituraTabela {
  if (!/pr[oó]xima assembleia/i.test(texto)) return { ok: false, motivo: "O PDF não traz a próxima assembleia." };
  const [a, m] = mes.split("-").map(Number);
  // janela: do mês anterior ao seguinte (fora dela é constituição do grupo etc.)
  const de = new Date(Date.UTC(a, m - 2, 1)).toISOString().slice(0, 10);
  const ate = new Date(Date.UTC(a, m + 1, 0)).toISOString().slice(0, 10);
  const datas = [...new Set([...texto.matchAll(/\b(\d{2})\/(\d{2})\/(20\d{2})\b/g)].map((x) => `${x[3]}-${x[2]}-${x[1]}`))]
    .filter((d) => d >= de && d <= ate)
    .sort();
  if (datas.length !== 3) return { ok: false, motivo: `Esperava 3 datas do mês e achei ${datas.length}.` };
  const data = datas[2];
  if (data.slice(0, 7) !== mes) return { ok: false, motivo: "A data lida não é do mês da tabela." };
  return { ok: true, data };
}

/** O mesmo grupo pode ter mais de um PDF (com/sem adesão): todos têm que concordar. */
export function juntarLeituras(leituras: LeituraTabela[]): LeituraTabela {
  const boas = leituras.filter((l): l is Extract<LeituraTabela, { ok: true }> => l.ok);
  if (boas.length === 0) return leituras[0] ?? { ok: false, motivo: "Sem PDF do grupo." };
  if (new Set(boas.map((l) => l.data)).size > 1) return { ok: false, motivo: "Os PDFs do grupo trazem datas diferentes." };
  // um PDF ilegível entre outros que concordam não invalida a data
  return boas[0];
}
