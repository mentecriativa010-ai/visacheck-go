import type {
  ChecklistItem,
  Parecer,
  ParecerStatus,
  RegraRegulatoria,
  ResultadoValidacao,
  ScoreRegulatorio,
} from "../types";

function severidadeRank(r: ResultadoValidacao): number {
  return { informativo: 0, atencao: 1, critico: 2, bloqueante: 3 }[r.severidade_efetiva];
}

function classificar(resultados: ResultadoValidacao[]): {
  status: ParecerStatus;
  risco: Parecer["risco_sanitario"];
} {
  const bloqueantes = resultados.filter(
    (r) => r.status !== "conforme" && r.severidade_efetiva === "bloqueante",
  ).length;
  const criticos = resultados.filter(
    (r) => r.status !== "conforme" && r.severidade_efetiva === "critico",
  ).length;

  if (bloqueantes > 0) return { status: "reprovado", risco: "critico" };
  if (criticos > 3) return { status: "revisao_necessaria", risco: "alto" };
  if (criticos > 0) return { status: "parcialmente_conforme", risco: "moderado" };
  return { status: "aprovado", risco: "baixo" };
}

export function gerarParecer(
  resultados: ResultadoValidacao[],
  regras: RegraRegulatoria[],
  score: ScoreRegulatorio,
  checklist: ChecklistItem[],
): Parecer {
  const { status, risco } = classificar(resultados);
  const regrasMap = new Map(regras.map((r) => [r.id, r]));
  const principais = resultados
    .filter((r) => r.status !== "conforme")
    .sort((a, b) => severidadeRank(b) - severidadeRank(a))
    .slice(0, 3)
    .map((r) => {
      const regra = regrasMap.get(r.regra_id);
      return regra ? `${regra.nome} (${regra.referencia_legal})` : r.regra_id;
    });

  const impactos: Record<ParecerStatus, string> = {
    aprovado: "Projeto compatível com as normas técnicas vigentes (RDC 050/2002, RDC 1002/2025, NBR 9050/2020).",
    parcialmente_conforme: "Projeto em conformidade parcial. Recomenda-se ajustes em itens críticos para garantir a aprovação conforme a RDC 050/2002 e NBR 9050/2020.",
    revisao_necessaria: "Projeto em desacordo com requisitos da RDC 050/2002 e/ou NBR 9050/2020. Revisão técnica obrigatória antes do protocolo.",
    reprovado: "Projeto com não conformidades bloqueantes perante a RDC 050/2002 e normas sanitárias vigentes. Bloqueado para protocolo.",
  };

  const resumo =
    `Score geral: ${score.score_geral}/100. ` +
    `Acessibilidade (NBR 9050/2020): ${score.score_acessibilidade}/100. ` +
    `Fluxo sanitário (RDC 050/2002): ${score.score_fluxo}/100. ` +
    (principais.length
      ? `Principais itens de atenção: ${principais.join("; ")}.`
      : "Nenhuma não conformidade relevante identificada.");

  const plano_de_acao: PlanoDeAcao[] = resultados
    .filter((r) => r.status !== "conforme")
    .map((r) => {
      const regra = regrasMap.get(r.regra_id);
      return {
        item: regra?.nome ?? "Item desconhecido",
        norma: regra ? `${regra.norma} (${regra.referencia_legal})` : "Norma não especificada",
        sugestao: regra?.sugestao_corretiva ?? "Revisar diretrizes da Vigilância Sanitária para este item.",
      };
    });

  return {
    status_final: status,
    risco_sanitario: risco,
    impacto_regulatorio: impactos[status],
    resumo_executivo: resumo,
    plano_de_acao,
    checklist,
  };
}