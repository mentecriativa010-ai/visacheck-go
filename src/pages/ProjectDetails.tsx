// @ts-nocheck
import { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { rotuloNorma, nomeNorma, infoNorma } from "@/lib/normasInfo";
import { MOTIVOS_NA_OCULTOS } from "@/lib/motivoNa";
import { Button } from "@/components/ui/button";
import ThemeToggle from "@/components/ThemeToggle";
import { FeedbackButton } from "@/components/FeedbackButton";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import {
  ShieldCheck, Home, Folder, BookOpen, LogOut, ArrowLeft,
  Loader2, AlertTriangle, CheckCircle, AlertOctagon, Info,
  FileText, Download, ClipboardList, BarChart2, RefreshCw,
  ChevronDown, ChevronRight, Menu, X,
} from "lucide-react";

interface Projeto {
  id: string;
  nome_projeto: string;
  tipo_estabelecimento: string;
  status: "pendente" | "analisando" | "aprovado" | "parcial" | "reprovado";
  created_at: string;
  score_conformidade: number;
}

interface NaoConformidade {
  codigo: string;
  nome: string;
  severidade: "bloqueante" | "critico" | "atencao" | "informativo";
  norma: string;
  descricao: string;
  referencia_legal: string; // Nova coluna
  sugestao: string; // Consultoria automatizada
}

interface ValidacaoCategoria {
  categoria: string;
  total: number;
  conformes: number;
  naoConformes: number;
  pendencias: number;
  percentual: number;
}

interface Parecer {
  norma: string;
  status: string;
  observacao: string;
  risco: string;
}

interface Pendencia {
  codigo: string;
  nome: string;
  norma: string;
  observacao: string;
}

export default function ProjectDetails() {
  const { id } = useParams<{ id: string }>();
  const [sidebarMobileAberta, setSidebarMobileAberta] = useState(false);
  const navigate = useNavigate();

  const [projeto, setProjeto] = useState<Projeto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [naoconformidades, setNaoConformidades] = useState<NaoConformidade[]>([]);
  const [resumoExecutivo, setResumoExecutivo] = useState("");
  const [validacoesPorCategoria, setValidacoesPorCategoria] = useState<ValidacaoCategoria[]>([]);
  const [pareceres, setPareceres] = useState<Parecer[]>([]);
  const [pendenciasInformacao, setPendenciasInformacao] = useState<Pendencia[]>([]);
  const [gruposAbertos, setGruposAbertos] = useState<Record<string, boolean>>({});
  const [exportando, setExportando] = useState(false);
  const [novaAnaliseOpen, setNovaAnaliseOpen] = useState(false);
  const [arquivoNovaAnalise, setArquivoNovaAnalise] = useState("");
  const [arquivoNovaAnaliseFile, setArquivoNovaAnaliseFile] = useState<File | null>(null);
  const [rodarNovaAnalise, setRodarNovaAnalise] = useState(false);
  const [temValidacoesReais, setTemValidacoesReais] = useState(false);

  useEffect(() => { fetchProjectAndUser(); }, [id]);

  const fetchProjectAndUser = async () => {
    if (!id) return;
    try {
      setLoading(true);
      setError("");

      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError || !user) { navigate("/login"); return; }

      const { data: projData, error: projError } = await supabase
        .from("projetos")
        .select("id, nome_projeto, tipo_estabelecimento, status, created_at, score_conformidade")
        .eq("id", id)
        .eq("user_id", user.id)
        .maybeSingle();

      if (projError) throw projError;
      if (!projData) {
        setError("Projeto não encontrado ou você não tem permissão para acessá-lo.");
        setLoading(false);
        return;
      }

      setProjeto(projData as Projeto);

      const { data: parecerData } = await supabase
        .from("pareceres")
        .select("parecer, nivel_risco")
        .eq("projeto_id", id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      // OBS: "pareceres" (por norma) NÃO é mais derivado daqui — esse registro
      // só guarda o resumo executivo em texto livre gerado pela IA. Os pareceres
      // por norma são calculados abaixo, a partir das validações reais (valData),
      // agrupadas por norma_origem. Isso evita exibir normas fixas/erradas que
      // não têm relação com o tipo de estabelecimento analisado.
      setResumoExecutivo(parecerData?.parecer || "");

      const { data: valData } = await supabase
        .from("validacoes")
        .select(`id, status, observacao, motivo_na, no_limite, regras_regulatorias (codigo, descricao, norma_origem, artigo_referencia, categoria)`)
        .eq("projeto_id", id);

      if (valData && valData.length > 0) {
        setTemValidacoesReais(true);
        const naoConformes = valData.filter((v: any) => v.status === "reprovado");
        setNaoConformidades(naoConformes.map((v: any) => {
          const regra = v.regras_regulatorias;
          return {
            codigo: regra?.codigo || v.id,
            nome: regra?.descricao?.slice(0, 60) || "Regra Regulatória",
            severidade: "atencao" as const,
            norma: regra?.norma_origem || "ANVISA",
            descricao: regra?.descricao || "Não conformidade detectada.",
            referencia_legal: regra?.referencia_legal || "Consulte a norma vigente.",
            sugestao: v.sugestao || "Revisar diretrizes da Vigilância Sanitária."
          };
        }));
        // Motivos de "não aplicável" que não devem virar pendência visível no relatório:
        // - "nao_existe": elemento simplesmente não existe nesse projeto (ex: piscina, playground,
        //   cilindro portátil de gás quando só há compressor fixo, rampa quando não há desnível)
        // - "dispensado": dispensa legal explícita já identificada no próprio projeto (ex: blindagem
        //   de raio-x dispensada para consultório individual Classe I/II)
        // - "verificar_in_loco": regra marcada como verificado_em_vistoria — falta de dado no papel
        //   é esperada, o fiscal confere presencialmente (ex: material/acesso do abrigo de resíduos)
        // Quando motivo_na é null (análises salvas antes dessa mudança), mostra por padrão — nunca
        // esconde algo por falta de classificação.
        setPendenciasInformacao(
          valData
            .filter((v: any) => v.status === "nao_aplicavel" && !MOTIVOS_NA_OCULTOS.includes(v.motivo_na))
            .map((v: any) => {
              const regra = v.regras_regulatorias;
              return {
                codigo: regra?.codigo || v.id,
                nome: regra?.descricao?.slice(0, 60) || "Regra Regulatória",
                norma: regra?.norma_origem || "Norma não identificada",
                observacao: v.observacao || "Não aplicável ao projeto/ambiente analisado.",
              };
            })
        );

        // Apenas itens aplicáveis (aprovado/reprovado) entram no total de cada
        // categoria — "não_aplicável" não conta nem a favor nem contra, senão
        // infla o total e distorce o percentual de conformidade (mesmo bug que
        // já corrigimos no cálculo do score geral). Pendências reais (elemento
        // existe, falta dado) são contadas à parte em vez de simplesmente
        // descartadas — senão uma categoria pode aparecer "100% conforme"
        // escondendo itens que ainda não têm veredito nenhum.
        const categoriaMap: Record<string, { total: number; conformes: number; naoConformes: number; pendencias: number }> = {};
        valData.forEach((v: any) => {
          const cat = v.regras_regulatorias?.categoria || "Geral";
          if (!categoriaMap[cat]) categoriaMap[cat] = { total: 0, conformes: 0, naoConformes: 0, pendencias: 0 };
          if (v.status === "nao_aplicavel") {
            if (!MOTIVOS_NA_OCULTOS.includes(v.motivo_na)) categoriaMap[cat].pendencias++;
            return;
          }
          categoriaMap[cat].total++;
          if (v.status === "aprovado") categoriaMap[cat].conformes++;
          else if (v.status === "reprovado") categoriaMap[cat].naoConformes++;
        });
        setValidacoesPorCategoria(Object.entries(categoriaMap).map(([cat, val]) => ({
          categoria: cat, total: val.total, conformes: val.conformes, naoConformes: val.naoConformes, pendencias: val.pendencias,
          percentual: val.total > 0 ? Math.round((val.conformes / val.total) * 100) : 100,
        })));

        // ── Pareceres por norma (dinâmico) ──
        // Agrupa as validações reais pela norma de origem de cada regra
        // (ex: "RDC-50-2002", "NBR-9050-2020"), em vez de exibir normas
        // fixas que não têm relação com o tipo de estabelecimento avaliado.
        // Mesma lógica de pendências do bloco acima: "todos conformes" só é
        // dito quando não sobra nenhum item pendente de informação para essa
        // norma — antes disso, uma norma com 3 conformes + 3 pendências era
        // reportada como "3/3, todos conformes", escondendo os outros 3 itens.
        const normaMap: Record<string, { total: number; conformes: number; naoConformes: number; pendencias: number }> = {};
        valData.forEach((v: any) => {
          const norma = v.regras_regulatorias?.norma_origem || "Norma não identificada";
          if (!normaMap[norma]) normaMap[norma] = { total: 0, conformes: 0, naoConformes: 0, pendencias: 0 };
          if (v.status === "nao_aplicavel") {
            if (!MOTIVOS_NA_OCULTOS.includes(v.motivo_na)) normaMap[norma].pendencias++;
            return;
          }
          normaMap[norma].total++;
          if (v.status === "aprovado") normaMap[norma].conformes++;
          else if (v.status === "reprovado") normaMap[norma].naoConformes++;
        });
        const pareceresDinamicos: Parecer[] = Object.entries(normaMap)
          .map(([norma, dados]) => {
            const semNaoConformes = dados.naoConformes === 0;
            const temPendencias = dados.pendencias > 0;
            const risco = !semNaoConformes ? (dados.naoConformes <= 2 ? "medio" : "alto") : (temPendencias ? "medio" : "baixo");
            const status = semNaoConformes ? (temPendencias ? "Conforme (c/ pendências)" : "Conforme") : "Requer atenção";
            const observacao = !semNaoConformes
              ? `${dados.naoConformes} de ${dados.total} item(ns) não conforme(s) nesta norma.`
              : temPendencias
                ? `${dados.total} item(ns) verificado(s) nesta norma, todos conformes — mas há ${dados.pendencias} item(ns) ainda pendente(s) de informação.`
                : `${dados.total} item(ns) verificado(s) nesta norma — todos conformes.`;
            return { norma, status, observacao, risco };
          })
          .sort((a, b) => a.norma.localeCompare(b.norma));
        setPareceres(pareceresDinamicos);
      } else {
        setTemValidacoesReais(false);
        setNaoConformidades([]);
        setPareceres([]);
        setPendenciasInformacao([]);
        setValidacoesPorCategoria([
          { categoria: "Acessibilidade", total: 8, conformes: 8, naoConformes: 0, pendencias: 0, percentual: 100 },
          { categoria: "Infraestrutura", total: 6, conformes: 6, naoConformes: 0, pendencias: 0, percentual: 100 },
          { categoria: "Higiene", total: 4, conformes: 4, naoConformes: 0, pendencias: 0, percentual: 100 },
          { categoria: "Gestão", total: 4, conformes: 4, naoConformes: 0, pendencias: 0, percentual: 100 },
        ]);
      }
    } catch (err: any) {
      console.error("Erro ao buscar detalhes do projeto:", err);
      setError(err.message || "Ocorreu um erro ao carregar os dados.");
    } finally {
      setLoading(false);
    }
  };

  const handleNovaAnalise = async () => {
    if (!id) return;
    try {
      setRodarNovaAnalise(true);
      if (arquivoNovaAnaliseFile) {
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          const fileExt = arquivoNovaAnaliseFile.name.split('.').pop();
          const filePath = `${user.id}/${Date.now()}.${fileExt}`;
          await supabase.storage.from("projetos-pdf").upload(filePath, arquivoNovaAnaliseFile);
          await supabase.from("projetos").update({ pdf_path: filePath, pdf_nome: arquivoNovaAnaliseFile.name }).eq("id", id);
        }
      }
      await supabase.from("validacoes").delete().eq("projeto_id", id);
      await supabase.from("pareceres").delete().eq("projeto_id", id);
      await supabase.from("projetos").update({ status: "pendente", score_conformidade: 0 }).eq("id", id);
      setNovaAnaliseOpen(false);
      setArquivoNovaAnalise("");
      setArquivoNovaAnaliseFile(null);
      await fetchProjectAndUser();
    } catch (err: any) {
      console.error("Erro ao rodar nova análise:", err);
    } finally {
      setRodarNovaAnalise(false);
    }
  };

  const handleLogout = async () => { await supabase.auth.signOut(); navigate("/login"); };

  // ─── Exportação em PDF formatado (laudo técnico) ─────────────────────────
  // Usa jsPDF + jspdf-autotable para montar um documento real, com tabelas,
  // cores da marca e paginação automática — texto pesquisável/copiável,
  // diferente do .txt simples que existia antes.
  const handleExportarPDF = async () => {
    if (!projeto) return;
    setExportando(true);
    try {
      const doc = new jsPDF({ unit: "mm", format: "a4" });
      const AZUL: [number, number, number] = [30, 58, 95];
      const VERDE: [number, number, number] = [22, 163, 74];
      const AMBAR: [number, number, number] = [217, 119, 6];
      const VERMELHO: [number, number, number] = [220, 38, 38];
      const CINZA: [number, number, number] = [107, 114, 128];
      const ESCURO: [number, number, number] = [30, 30, 30];
      const MARGEM = 14;
      const LARGURA_UTIL = 182;
      let y = 0;

      const corDoScore = scoreCalculado >= 80 ? VERDE : scoreCalculado >= 50 ? AMBAR : VERMELHO;

      const desenharRodapes = () => {
        const total = doc.getNumberOfPages();
        for (let i = 1; i <= total; i++) {
          doc.setPage(i);
          doc.setFont("helvetica", "normal");
          doc.setFontSize(7.5);
          doc.setTextColor(...CINZA);
          doc.text(
            `Relatório gerado pelo VISAcheck GO em ${new Date().toLocaleString("pt-BR")}`,
            MARGEM, 290
          );
          doc.text(`Página ${i} de ${total}`, 210 - MARGEM, 290, { align: "right" });
        }
      };

      // Cabeçalho
      doc.setFillColor(...AZUL);
      doc.rect(0, 0, 210, 24, "F");
      doc.setTextColor(255, 255, 255);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(14);
      doc.text("VISAcheck GO", MARGEM, 12);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.5);
      doc.text("Relatório de Conformidade Regulatória — Diagnóstico Arquitetônico Automatizado", MARGEM, 18);
      y = 32;

      // Título do projeto + status
      doc.setTextColor(...ESCURO);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(15);
      doc.text(projeto.nome_projeto, MARGEM, y);
      y += 6;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9.5);
      doc.setTextColor(...CINZA);
      doc.text(`Laudo Técnico: ${projeto.tipo_estabelecimento}`, MARGEM, y);
      doc.text(`Data: ${new Date(projeto.created_at).toLocaleDateString("pt-BR")}`, 210 - MARGEM, y, { align: "right" });
      y += 10;

      // Score
      doc.setFont("helvetica", "bold");
      doc.setFontSize(26);
      doc.setTextColor(...corDoScore);
      doc.text(`${scoreCalculado}%`, MARGEM, y + 8);
      doc.setFontSize(9);
      doc.setTextColor(...CINZA);
      doc.setFont("helvetica", "normal");
      doc.text("Score de Conformidade", MARGEM, y + 14);

      doc.setFillColor(...corDoScore);
      doc.roundedRect(MARGEM + 42, y - 1, 45, 8, 1.5, 1.5, "F");
      doc.setTextColor(255, 255, 255);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9);
      const rotuloStatus = scoreCalculado === 100 ? "APROVADO" : statusEfetivo.toUpperCase();
      doc.text(rotuloStatus, MARGEM + 42 + 22.5, y + 4.5, { align: "center" });
      y += 22;

      // Resumo executivo
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9);
      doc.setTextColor(...CINZA);
      doc.text("RESUMO EXECUTIVO", MARGEM, y);
      y += 5;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9.5);
      doc.setTextColor(...ESCURO);
      const resumoTexto = resumoExecutivo || getResumoExecutivo(projeto, naoconformidades.length);
      const linhasResumo = doc.splitTextToSize(resumoTexto, LARGURA_UTIL);
      doc.text(linhasResumo, MARGEM, y);
      y += linhasResumo.length * 4.5 + 8;

      // Validações por Categoria
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11.5);
      doc.setTextColor(...AZUL);
      doc.text("Validações por Categoria", MARGEM, y);
      y += 4;
      autoTable(doc, {
        startY: y,
        head: [["Categoria", "Conformes", "Não Conformes", "Pendências", "Conformidade"]],
        body: validacoesPorCategoria.map(v => [v.categoria, String(v.conformes), String(v.naoConformes), String(v.pendencias), `${v.percentual}%`]),
        theme: "grid",
        headStyles: { fillColor: AZUL, textColor: 255, fontSize: 9, fontStyle: "bold" },
        bodyStyles: { fontSize: 9, textColor: ESCURO },
        margin: { left: MARGEM, right: MARGEM },
      });
      y = (doc as any).lastAutoTable.finalY + 10;

      // Não-Conformidades
      if (y > 250) { doc.addPage(); y = 18; }
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11.5);
      doc.setTextColor(...AZUL);
      doc.text(`Não-Conformidades (${naoconformidades.length})`, MARGEM, y);
      y += 6;
      if (naoconformidades.length === 0) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(9.5);
        doc.setTextColor(...VERDE);
        doc.text("Nenhuma irregularidade identificada — o projeto atende a todas as especificações verificadas.", MARGEM, y);
        y += 10;
      } else {
        autoTable(doc, {
          startY: y,
          head: [["Código", "Norma", "Descrição", "Referência Legal", "Sugestão"]],
          body: naoconformidades.map(nc => [
            nc.codigo, 
            nc.norma, 
            nc.descricao, 
            nc.referencia_legal, 
            nc.sugestao
          ]),
          theme: "grid",
          headStyles: { fillColor: VERMELHO, textColor: 255, fontSize: 9, fontStyle: "bold" },
          bodyStyles: { fontSize: 8.5, textColor: ESCURO },
          columnStyles: { 
            0: { cellWidth: 15 }, 
            1: { cellWidth: 20 }, 
            2: { cellWidth: 65 }, 
            3: { cellWidth: 35 }, 
            4: { cellWidth: 35 } 
          },
          margin: { left: MARGEM, right: MARGEM },
        });
        y = (doc as any).lastAutoTable.finalY + 10;
      }

      // Pareceres Técnicos por Norma
      if (y > 250) { doc.addPage(); y = 18; }
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11.5);
      doc.setTextColor(...AZUL);
      doc.text("Pareceres Técnicos por Norma", MARGEM, y);
      y += 4;
      autoTable(doc, {
        startY: y,
        head: [["Norma", "Status", "Risco", "Observação"]],
        body: pareceres.map(p => [p.norma, p.status, p.risco.toUpperCase(), p.observacao]),
        theme: "grid",
        headStyles: { fillColor: AZUL, textColor: 255, fontSize: 9, fontStyle: "bold" },
        bodyStyles: { fontSize: 8.5, textColor: ESCURO },
        columnStyles: { 0: { cellWidth: 32 }, 1: { cellWidth: 24 }, 2: { cellWidth: 20 }, 3: { cellWidth: 106 } },
        margin: { left: MARGEM, right: MARGEM },
      });
      y = (doc as any).lastAutoTable.finalY + 10;

      // Observações / Pendências de Informação (em página nova, geralmente é a seção mais longa)
      if (pendenciasInformacao.length > 0) {
        doc.addPage();
        y = 18;
        doc.setFont("helvetica", "bold");
        doc.setFontSize(11.5);
        doc.setTextColor(...AZUL);
        doc.text(`Observações / Pendências de Informação (${pendenciasInformacao.length})`, MARGEM, y);
        y += 4;
        autoTable(doc, {
          startY: y,
          head: [["Código", "Norma", "Observação"]],
          body: pendenciasInformacao.map(p => [p.codigo, p.norma, p.observacao]),
          theme: "grid",
          headStyles: { fillColor: CINZA, textColor: 255, fontSize: 9, fontStyle: "bold" },
          bodyStyles: { fontSize: 8, textColor: ESCURO },
          columnStyles: { 0: { cellWidth: 26 }, 1: { cellWidth: 30 }, 2: { cellWidth: 126 } },
          margin: { left: MARGEM, right: MARGEM },
        });
      }

      desenharRodapes();
      doc.save(`Relatório_${projeto.nome_projeto.replace(/\s+/g, "_")}.pdf`);
    } finally {
      setExportando(false);
    }
  };

  // Usa SEMPRE o score persistido em score_conformidade (calculado no Analise.tsx
  // como conformes/aplicáveis, item a item — peso igual para cada item).
  // Antes esse valor era recalculado aqui como média dos percentuais por
  // categoria, o que dava um número DIFERENTE do que está salvo no banco
  // (ex: categoria "Gestão" com 1 item pesava igual a "Infraestrutura" com
  // 32 itens, distorcendo a média). Resultado: a mesma análise mostrava
  // 95% em uma tela e 96% em outra. Agora as duas telas leem o mesmo valor.
  const scoreCalculado = projeto?.score_conformidade ?? (projeto?.status === "aprovado" ? 100 : 0);

  const pendenciasPorNorma = pendenciasInformacao.reduce((acc: Record<string, Pendencia[]>, p) => {
    const norma = p.norma || "Norma não identificada";
    if (!acc[norma]) acc[norma] = [];
    acc[norma].push(p);
    return acc;
  }, {});
  const toggleGrupo = (norma: string) => setGruposAbertos(prev => ({ ...prev, [norma]: !prev[norma] }));

  const getStatusEfetivo = (proj: Projeto) => {
    if (scoreCalculado === 100 || proj.status === "aprovado") return "aprovado";
    if (scoreCalculado >= 50) return "parcial";
    if (scoreCalculado > 0) return "reprovado";
    return proj.status;
  };

  const getStatusBadge = (proj: Projeto) => {
    const status = getStatusEfetivo(proj);
    switch (status) {
      case "aprovado": return <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-green-50 dark:bg-green-950 text-[#16A34A] dark:text-green-400 border border-green-200 dark:border-green-800"><span className="w-1.5 h-1.5 rounded-full bg-[#16A34A]" />APROVADO ✓</span>;
      case "analisando": return <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-blue-50 dark:bg-blue-950 text-primary border border-blue-200 dark:border-blue-800"><span className="w-1.5 h-1.5 rounded-full bg-[#1E3A5F]" />Em análise</span>;
      case "reprovado":
      case "parcial": return <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-red-50 dark:bg-red-950 text-[#DC2626] dark:text-red-400 border border-red-200 dark:border-red-800"><span className="w-1.5 h-1.5 rounded-full bg-[#DC2626]" />Reprovado</span>;
      default: return <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-muted text-muted-foreground border border-border"><span className="w-1.5 h-1.5 rounded-full bg-muted-foreground" />Pendente</span>;
    }
  };

  const getSeveridadeBadge = (severidade: NaoConformidade["severidade"]) => {
    switch (severidade) {
      case "bloqueante": return <span className="px-2.5 py-0.5 rounded text-[10px] font-bold uppercase bg-red-100 dark:bg-red-950 text-[#DC2626] dark:text-red-400 border border-red-200 dark:border-red-800 flex items-center gap-1"><AlertOctagon className="w-3 h-3" />Bloqueante</span>;
      case "critico": return <span className="px-2.5 py-0.5 rounded text-[10px] font-bold uppercase bg-orange-100 dark:bg-orange-950 text-[#D97706] dark:text-orange-400 border border-orange-200 dark:border-orange-800 flex items-center gap-1"><AlertTriangle className="w-3 h-3" />Crítico</span>;
      case "atencao": return <span className="px-2.5 py-0.5 rounded text-[10px] font-bold uppercase bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-800 flex items-center gap-1"><AlertTriangle className="w-3 h-3" />Atenção</span>;
      default: return <span className="px-2.5 py-0.5 rounded text-[10px] font-bold uppercase bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-400 border border-blue-100 dark:border-blue-800 flex items-center gap-1"><Info className="w-3 h-3" />Informativo</span>;
    }
  };

  const getRiscoBadge = (risco: string) => {
    switch (risco) {
      case "alto": return <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800">Risco Alto</span>;
      case "medio": return <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-800">Risco Médio</span>;
      case "baixo": return <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-green-50 dark:bg-green-950 text-green-700 dark:text-green-400 border border-green-200 dark:border-green-800">Risco Baixo</span>;
      default: return <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-muted text-muted-foreground border border-border">Indefinido</span>;
    }
  };

  const getResumoExecutivo = (proj: Projeto, totalInfracoes: number) => {
    const nomeEst = proj.tipo_estabelecimento || "Estabelecimento de Saúde";
    if (scoreCalculado === 100 || proj.status === "aprovado")
      return `O projeto "${proj.nome_projeto}" foi analisado à luz das normas regulatórias vigentes para ${nomeEst}. Não foram identificadas não-conformidades impeditivas.`;
    if (proj.status === "pendente" && !temValidacoesReais)
      return `O projeto "${proj.nome_projeto}" foi cadastrado e aguarda a análise regulatória.`;
    return `O diagnóstico para "${proj.nome_projeto}" (${nomeEst}) identificou ${totalInfracoes} não-conformidades. Score global: ${scoreCalculado}%.`;
  };

  const statusEfetivo = projeto ? getStatusEfetivo(projeto) : "pendente";
  const temNaoConformidades = naoconformidades.length > 0;

  const getMensagemScore = () => {
    if (statusEfetivo === "aprovado") return "Análise concluída com êxito";
    if (!projeto?.status === "pendente") return "Aguardando análise do projeto";
    return "Ajustes sanitários pendentes";
  };

  return (
    <div className="min-h-screen flex bg-background text-foreground overflow-x-hidden">
      {sidebarMobileAberta && (<div className="fixed inset-0 bg-background/60 z-20 lg:hidden" onClick={() => setSidebarMobileAberta(false)} />)}
      <aside className={`w-64 border-r border-border bg-card flex flex-col fixed h-full z-30 transition-transform duration-200 ${sidebarMobileAberta ? "translate-x-0" : "-translate-x-full"} lg:translate-x-0`}>
        <div className="p-6 border-b border-border flex items-center justify-between gap-3">
          <div className="flex items-center gap-3"><ShieldCheck className="w-6 h-6 text-primary" />
          <span className="text-xl font-bold tracking-tight text-primary">VISAcheck GO</span></div>
        <button onClick={() => setSidebarMobileAberta(false)} className="lg:hidden text-muted-foreground hover:text-foreground" aria-label="Fechar menu"><X className="w-5 h-5" /></button></div>
        <nav className="flex-1 px-4 py-6 space-y-1.5">
          <button onClick={() => navigate("/dashboard")} className="w-full flex items-center gap-3 px-4 py-3 rounded-lg text-sm font-medium transition-all duration-200 text-muted-foreground hover:bg-muted hover:text-foreground"><Home className="w-4 h-4" />Dashboard</button>
          <button onClick={() => navigate("/dashboard")} className="w-full flex items-center gap-3 px-4 py-3 rounded-lg text-sm font-medium transition-all duration-200 bg-primary/5 text-primary"><Folder className="w-4 h-4" />Meus Projetos</button>
          <button onClick={() => navigate("/dashboard")} className="w-full flex items-center gap-3 px-4 py-3 rounded-lg text-sm font-medium transition-all duration-200 text-muted-foreground hover:bg-muted hover:text-foreground"><BookOpen className="w-4 h-4" />Base de Normas</button>
        </nav>
        <div className="p-4 border-t border-border space-y-3">
          <div className="flex items-center justify-between px-2">
            <span className="text-xs text-muted-foreground">Tema</span>
            <ThemeToggle />
          </div>
          <button onClick={handleLogout} className="w-full flex items-center gap-3 px-4 py-3 rounded-lg text-sm font-medium text-destructive hover:bg-red-50 dark:hover:bg-red-950 transition-all duration-200"><LogOut className="w-4 h-4" />Sair</button>
        </div>
      </aside>

      <main className="flex-1 min-w-0 lg:pl-64 min-h-screen flex flex-col">
        <header className="border-b border-border bg-card py-4 px-4 sm:py-5 sm:px-8 flex flex-col sm:flex-row gap-3 sm:justify-between sm:items-center sticky top-0 z-10 shadow-sm">
          <div className="flex items-center gap-3 sm:gap-4 min-w-0"><button onClick={() => setSidebarMobileAberta(true)} className="lg:hidden text-muted-foreground hover:text-foreground -ml-1 p-1 shrink-0" aria-label="Abrir menu"><Menu className="w-5 h-5" /></button>
            <Button variant="outline" size="icon" className="h-8 w-8 rounded-lg" onClick={() => navigate("/dashboard")}><ArrowLeft className="w-4 h-4" /></Button>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-xl font-semibold text-foreground">
                  {loading ? <span className="h-6 w-48 bg-muted animate-pulse rounded block" /> : projeto?.nome_projeto}
                </h1>
                {!loading && projeto && getStatusBadge(projeto)}
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                {loading ? <span className="h-3 w-32 bg-muted animate-pulse rounded block" /> : `Laudo Técnico: ${projeto?.tipo_estabelecimento}`}
              </p>
            </div>
          </div>
          {!loading && projeto && (
            <div className="flex flex-wrap items-center gap-3">
              {temNaoConformidades && (
                <Button onClick={() => setNovaAnaliseOpen(true)} disabled={rodarNovaAnalise} variant="outline" className="border-[#1E3A5F] text-primary hover:bg-primary/5 flex items-center gap-2 text-sm">
                  {rodarNovaAnalise ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                  Nova Análise
                </Button>
              )}
              <Button onClick={handleExportarPDF} disabled={exportando} className="bg-[#1E3A5F] hover:bg-[#162d4a] text-white flex items-center gap-2 text-sm">
                {exportando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                Exportar Relatório
              </Button>
            </div>
          )}
        </header>

        <div className="flex-1 p-8 space-y-8 max-w-5xl w-full mx-auto">
          {loading ? (
            <div className="min-h-[400px] flex flex-col justify-center items-center gap-3">
              <Loader2 className="w-8 h-8 animate-spin text-primary" />
              <p className="text-sm text-muted-foreground">Buscando laudo do projeto...</p>
            </div>
          ) : error ? (
            <div className="bg-card border border-red-200 dark:border-red-800 rounded-xl p-8 text-center max-w-lg mx-auto shadow-sm">
              <AlertOctagon className="w-12 h-12 text-[#DC2626] mx-auto mb-4" />
              <h3 className="text-base font-bold mb-2 text-foreground">Erro ao carregar projeto</h3>
              <p className="text-sm text-muted-foreground mb-6">{error}</p>
              <Button onClick={() => navigate("/dashboard")} className="bg-[#1E3A5F]">Voltar ao Dashboard</Button>
            </div>
          ) : projeto && (
            <div className="space-y-8">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <div className="bg-card border border-border p-6 rounded-xl shadow-sm flex flex-col justify-between md:col-span-1">
                  <div>
                    <h3 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase mb-4">Score de Conformidade</h3>
                    <div className="flex items-baseline gap-1.5 mb-2">
                      <span className={`text-4xl font-extrabold tracking-tight ${scoreCalculado >= 80 ? "text-[#16A34A]" : scoreCalculado >= 50 ? "text-[#D97706]" : "text-[#DC2626]"}`}>{scoreCalculado}%</span>
                      <span className="text-xs text-muted-foreground">de aprovação</span>
                    </div>
                  </div>
                  <div className="space-y-2 mt-4">
                    <div className="w-full bg-muted rounded-full h-3.5 overflow-hidden border border-border">
                      <div className={`h-full rounded-full transition-all duration-500 ${scoreCalculado >= 80 ? "bg-[#16A34A]" : scoreCalculado >= 50 ? "bg-[#D97706]" : "bg-[#DC2626]"}`} style={{ width: `${scoreCalculado}%` }} />
                    </div>
                    <span className="text-[10px] text-muted-foreground block text-right font-medium">{getMensagemScore()}</span>
                  </div>
                </div>
                <div className="bg-card border border-border p-6 rounded-xl shadow-sm md:col-span-2 flex flex-col justify-between">
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">Resumo Executivo</h3>
                    <p className="text-sm leading-relaxed text-foreground/90">{resumoExecutivo || getResumoExecutivo(projeto, naoconformidades.length)}</p>
                  </div>
                  <div className="mt-4 pt-4 border-t border-border flex items-center gap-2 text-xs text-muted-foreground">
                    <CheckCircle className="w-4 h-4 text-green-500 flex-shrink-0" />
                    <span>{pareceres.length > 0 ? `Análise executada de acordo com: ${pareceres.map(p => rotuloNorma(p.norma)).join("; ")}.` : "Análise executada de acordo com as normas da ANVISA e ABNT aplicáveis."}</span>
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <div className="flex items-center gap-2">
                  <BarChart2 className="w-5 h-5 text-primary" />
                  <h2 className="text-base font-bold text-foreground">Validações por Categoria</h2>
                </div>
                <div className="bg-card border border-border rounded-xl shadow-sm overflow-hidden">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-muted border-b border-border">
                        <th className="text-left px-6 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">Categoria</th>
                        <th className="text-center px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">Conformes</th>
                        <th className="text-center px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">Não Conformes</th>
                        <th className="text-center px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">Pendências</th>
                        <th className="text-left px-6 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider w-48">Conformidade</th>
                        <th className="text-center px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {validacoesPorCategoria.map((v) => (
                        <tr key={v.categoria} className="hover:bg-muted/50 transition-colors">
                          <td className="px-6 py-4 font-medium text-foreground">{v.categoria}</td>
                          <td className="px-4 py-4 text-center text-green-700 dark:text-green-400 font-semibold">{v.conformes}</td>
                          <td className="px-4 py-4 text-center">{v.naoConformes > 0 ? <span className="text-red-600 dark:text-red-400 font-semibold">{v.naoConformes}</span> : <span className="text-muted-foreground">0</span>}</td>
                          <td className="px-4 py-4 text-center">{v.pendencias > 0 ? <span className="text-amber-600 dark:text-amber-400 font-semibold">{v.pendencias}</span> : <span className="text-muted-foreground">0</span>}</td>
                          <td className="px-6 py-4">
                            <div className="flex items-center gap-2">
                              <div className="flex-1 bg-muted rounded-full h-2 overflow-hidden">
                                <div className={`h-full rounded-full ${v.percentual >= 80 ? "bg-[#16A34A]" : v.percentual >= 50 ? "bg-[#D97706]" : "bg-[#DC2626]"}`} style={{ width: `${v.percentual}%` }} />
                              </div>
                              <span className="text-xs font-semibold text-foreground/80 w-10 text-right">{v.percentual}%</span>
                            </div>
                          </td>
                          <td className="px-4 py-4 text-center">{v.naoConformes === 0 && v.pendencias === 0 ? <CheckCircle className="w-5 h-5 text-green-500 mx-auto" /> : <AlertTriangle className="w-5 h-5 text-amber-500 mx-auto" />}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="space-y-4">
                <div className="flex justify-between items-center">
                  <h2 className="text-base font-bold text-foreground">Não-Conformidades ({naoconformidades.length})</h2>
                  <span className="text-xs text-muted-foreground font-medium">Regulamento: RDC-50/2002 (infraestrutura física de estabelecimentos de saúde) e correlatas</span>
                </div>
                {naoconformidades.length === 0 ? (
                  <div className="bg-card border border-border rounded-xl p-12 text-center shadow-sm">
                    <CheckCircle className="w-12 h-12 text-[#16A34A] mx-auto mb-4" />
                    <h3 className="text-base font-semibold text-foreground">
                      {scoreCalculado === 100 ? "Parabéns! Nenhuma irregularidade" : "Nenhuma irregularidade identificada"}
                    </h3>
                    <p className="text-sm text-muted-foreground mt-1">
                      {scoreCalculado === 100 ? "O projeto atende a todas as especificações sanitárias analisadas." : "Aguardando análise regulatória do projeto."}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-5">
                    <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl p-4 flex items-start gap-3">
                      <RefreshCw className="w-5 h-5 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
                      <div>
                        <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">Correções necessárias</p>
                        <p className="text-xs text-amber-700 dark:text-amber-400 mt-0.5">Após corrigir o projeto, clique em <strong>Nova Análise</strong> para submeter o projeto corrigido.</p>
                      </div>
                    </div>
                    {naoconformidades.map((nc, idx) => (
                      <div key={idx} className="bg-card border border-border rounded-xl p-6 shadow-sm space-y-4">
                        <div className="flex flex-wrap justify-between items-start gap-3">
                          <div className="space-y-1">
                            <span className="text-xs font-mono font-bold text-muted-foreground">{nc.codigo}</span>
                            <h3 className="text-sm font-bold text-foreground">{nc.nome}</h3>
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-primary tracking-wide uppercase bg-muted border border-border px-2 py-0.5 rounded">Norma: {rotuloNorma(nc.norma)}</span>
                          </div>
                          {getSeveridadeBadge(nc.severidade)}
                        </div>
                        <div className="space-y-1.5">
                          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">Detalhamento</span>
                          <p className="text-xs text-foreground/80 leading-relaxed bg-muted/50 border border-border p-3 rounded-lg">{nc.descricao}</p>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div className="border border-muted-foreground/20 p-4 rounded-lg space-y-1.5">
                            <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">Referência Legal</span>
                            <p className="text-xs text-foreground font-medium">{nc.referencia_legal}</p>
                          </div>
                          <div className="border border-green-200 dark:border-green-800 bg-green-50/30 dark:bg-green-950/20 p-4 rounded-lg space-y-1.5">
                            <span className="text-[10px] font-bold text-[#16A34A] dark:text-green-400 uppercase tracking-wider block">Sugestão de Correção</span>
                            <p className="text-xs text-foreground font-medium">{nc.sugestao}</p>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {pendenciasInformacao.length > 0 && (
                <div className="space-y-4">
                  <div className="flex justify-between items-center">
                    <h2 className="text-base font-bold text-foreground">Observações / Pendências de Informação ({pendenciasInformacao.length})</h2>
                    <span className="text-xs text-muted-foreground font-medium">Agrupado por norma — clique para expandir</span>
                  </div>
                  <div className="space-y-3">
                    {Object.entries(pendenciasPorNorma).map(([norma, itens]) => {
                      const aberto = !!gruposAbertos[norma];
                      return (
                        <div key={norma} className="bg-card border border-border rounded-xl shadow-sm overflow-hidden">
                          <button
                            type="button"
                            onClick={() => toggleGrupo(norma)}
                            className="w-full flex items-center justify-between px-6 py-3.5 hover:bg-muted/30 transition-colors"
                          >
                            <div className="flex items-center gap-2">
                              {aberto ? <ChevronDown className="w-4 h-4 text-muted-foreground" /> : <ChevronRight className="w-4 h-4 text-muted-foreground" />}
                              <span className="text-[10px] font-bold text-primary tracking-wide uppercase bg-primary/10 px-2 py-0.5 rounded">{rotuloNorma(norma)}</span>
                            </div>
                            <span className="text-xs font-semibold text-muted-foreground">{itens.length} item(ns)</span>
                          </button>
                          {aberto && (
                            <div className="border-t border-border divide-y divide-border">
                              {itens.map((p, idx) => (
                                <div key={idx} className="px-6 py-4 space-y-1.5">
                                  <div className="flex items-start justify-between gap-3">
                                    <span className="text-xs font-mono font-bold text-muted-foreground">{p.codigo}</span>
                                    <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-muted text-muted-foreground border border-border flex-shrink-0">Não aplicável</span>
                                  </div>
                                  <h3 className="text-sm font-bold text-foreground">{p.nome}</h3>
                                  <p className="text-xs text-foreground/80 leading-relaxed bg-muted/50 border border-border p-3 rounded-lg italic">{p.observacao}</p>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-4">
                <div className="flex items-center gap-2">
                  <ClipboardList className="w-5 h-5 text-primary" />
                  <h2 className="text-base font-bold text-foreground">Pareceres Técnicos por Norma</h2>
                </div>
                {pareceres.length === 0 ? (
                  <div className="bg-card border border-border rounded-xl p-8 text-center shadow-sm">
                    <ClipboardList className="w-8 h-8 text-muted-foreground mx-auto mb-3" />
                    <p className="text-sm text-muted-foreground">Aguardando análise — os pareceres por norma aparecem aqui após a validação do projeto.</p>
                  </div>
                ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {pareceres.map((p, idx) => (
                    <div key={idx} className="bg-card border border-border rounded-xl p-6 shadow-sm space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <FileText className="w-4 h-4 text-primary flex-shrink-0" />
                          <div><h3 className="text-sm font-bold text-foreground leading-tight">{nomeNorma(p.norma)}</h3>{infoNorma(p.norma) && <p className="text-xs text-muted-foreground mt-0.5 leading-snug">{infoNorma(p.norma)!.tema}</p>}</div>
                        </div>
                        {getRiscoBadge(p.risco)}
                      </div>
                      <div className="flex items-center gap-2">
                        {p.status === "Conforme" ? <CheckCircle className="w-4 h-4 text-green-500 flex-shrink-0" /> : <Loader2 className="w-4 h-4 text-muted-foreground flex-shrink-0" />}
                        <span className={`text-sm font-semibold ${p.status === "Conforme" ? "text-green-700 dark:text-green-400" : "text-muted-foreground"}`}>{p.status}</span>
                      </div>
                      <p className="text-xs text-foreground/80 leading-relaxed bg-muted border border-border p-3 rounded-lg">{p.observacao}</p>
                    </div>
                  ))}
                </div>
                )}
              </div>
            </div>
          )}
        </div>
      </main>

      {novaAnaliseOpen && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-card border border-border rounded-2xl shadow-xl w-full max-w-md p-6 space-y-5">
            <div className="flex items-center gap-3">
              <RefreshCw className="w-5 h-5 text-primary" />
              <h2 className="text-base font-bold text-foreground">Nova Análise Regulatória</h2>
            </div>
            <p className="text-sm text-foreground/80">Anexe o projeto corrigido para substituir o anterior e iniciar nova análise.</p>
            <div className="space-y-2">
              <label className="text-xs font-semibold text-foreground/90 block">Projeto corrigido (PDF / DWG)</label>
              <div className="flex gap-2">
                <input type="text" placeholder="Selecione o arquivo corrigido..." value={arquivoNovaAnalise} readOnly
                  className="flex-1 h-9 px-3 rounded-md border border-input bg-muted text-foreground text-sm cursor-pointer"
                  onClick={() => document.getElementById("nova-analise-file")?.click()} />
                <button type="button" onClick={() => document.getElementById("nova-analise-file")?.click()} className="px-3 h-9 rounded-md border border-input text-sm hover:bg-muted text-foreground">Procurar</button>
              </div>
              <input id="nova-analise-file" type="file" accept=".pdf,.dwg,.dxf" className="hidden"
                onChange={(e) => { const file = e.target.files?.[0]; if (file) { setArquivoNovaAnaliseFile(file); setArquivoNovaAnalise(file.name); } }} />
            </div>
            <div className="bg-amber-50 dark:bg-amber-950 border border-amber-200 dark:border-amber-800 rounded-lg p-3 text-xs text-amber-700 dark:text-amber-300">
              <strong>Atenção:</strong> Os resultados anteriores serão substituídos.
            </div>
            <div className="flex gap-3">
              <button onClick={() => { setNovaAnaliseOpen(false); setArquivoNovaAnalise(""); }} disabled={rodarNovaAnalise}
                className="flex-1 h-9 rounded-md border border-input text-sm hover:bg-muted text-foreground disabled:opacity-50">Cancelar</button>
              <button onClick={handleNovaAnalise} disabled={rodarNovaAnalise}
                className="flex-1 h-9 rounded-md bg-[#1E3A5F] text-white text-sm font-semibold hover:bg-[#162d4a] disabled:opacity-50 flex items-center justify-center gap-2">
                {rodarNovaAnalise ? <><Loader2 className="w-4 h-4 animate-spin" />Processando...</> : <><RefreshCw className="w-4 h-4" />Iniciar Nova Análise</>}
              </button>
            </div>
          </div>
        </div>
      )}
        <FeedbackButton />
    </div>
  );
}