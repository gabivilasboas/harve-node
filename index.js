require("dotenv").config();

const express = require("express");
const { createClient } = require("@supabase/supabase-js");

const { SUPABASE_URL, SUPABASE_KEY } = process.env;
const PORTA = process.env.PORT || 3000;

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error("Defina SUPABASE_URL e SUPABASE_KEY no arquivo .env");
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

const app = express();

app.use(express.json());

app.get("/health", (req, res) => {
  res.status(200).json({ servico: "financas-claudia", versao: "1.0.0" });
});

app.get("/status", (req, res) => {
  res.status(200).json({
    nome: "API da Cláudia",
    versao: "1.0.0",
    hora: new Date().toISOString(),
  });
});

// Campo preenchido = texto com pelo menos um caractere que nao seja espaco
function estaPreenchido(campo) {
  return typeof campo === "string" && campo.trim() !== "";
}

// Id valido = inteiro positivo (aceita 1 ou "1")
function ehIdValido(campo) {
  const numero = Number(campo);
  return campo !== null && campo !== "" && Number.isInteger(numero) && numero > 0;
}

app.post("/lancamentos", async (req, res) => {
  const {
    usuario_id,
    conta_id,
    categoria_id,
    tipo,
    valor: valorRecebido,
    data_lancamento,
    descricao,
  } = req.body || {};

  // Aceita apenas string ou number (rejeita null, booleanos, arrays, objetos)
  const tipoValido =
    typeof valorRecebido === "number" ||
    (typeof valorRecebido === "string" && valorRecebido.trim() !== "");

  const valor = tipoValido ? Number(valorRecebido) : NaN;

  if (!Number.isFinite(valor) || valor <= 0) {
    return res.status(400).json({ erro: "valor_invalido" });
  }

  const erros = [];
  if (!ehIdValido(usuario_id)) erros.push("usuario_id");
  if (!ehIdValido(conta_id)) erros.push("conta_id");
  if (!ehIdValido(categoria_id)) erros.push("categoria_id");
  if (tipo !== "entrada" && tipo !== "saida") erros.push("tipo");
  if (!estaPreenchido(data_lancamento)) erros.push("data_lancamento");
  if (!estaPreenchido(descricao)) erros.push("descricao");

  if (erros.length > 0) {
    return res.status(400).json({ erros });
  }

  const { data, error } = await supabase
    .from("lancamentos")
    .insert({
      usuario_id: Number(usuario_id),
      conta_id: Number(conta_id),
      categoria_id: Number(categoria_id),
      tipo,
      valor,
      data_lancamento,
      descricao,
    })
    .select("lancamento_id")
    .single();

  if (error) {
    // O detalhe fica so no log do servidor; o cliente recebe mensagem propria
    console.error("Erro do Supabase ao inserir lancamento:", error);
    return res.status(500).json({ erro: "nao_foi_possivel_salvar_lancamento" });
  }

  res.status(201).json({ lancamento_id: data.lancamento_id });
});

const USUARIO_ID_PADRAO = 1;
const FORMATO_MES = /^\d{4}-(0[1-9]|1[0-2])$/;

// Converte para centavos inteiros para somar sem erro de arredondamento
function emCentavos(valor) {
  return Math.round(Number(valor) * 100);
}

app.get("/transacoes", async (req, res) => {
  const { mes } = req.query;

  // typeof garante texto: ?mes=a&mes=b chega como lista e e recusado
  if (typeof mes !== "string" || !FORMATO_MES.test(mes)) {
    return res.status(400).json({ erro: "mes_invalido", formato: "AAAA-MM" });
  }

  // Periodo = do dia 1 do mes ate antes do dia 1 do mes seguinte.
  // Contas so com texto e inteiros: nao depende do fuso do servidor.
  const [ano, numeroMes] = mes.split("-").map(Number);
  const anoSeguinte = numeroMes === 12 ? ano + 1 : ano;
  const mesSeguinte = numeroMes === 12 ? 1 : numeroMes + 1;
  const inicio = `${mes}-01`;
  const fim = `${anoSeguinte}-${String(mesSeguinte).padStart(2, "0")}-01`;

  const { data, error } = await supabase
    .from("lancamentos")
    .select(
      "lancamento_id, conta_id, categoria_id, tipo, valor, data_lancamento, descricao"
    )
    .eq("usuario_id", USUARIO_ID_PADRAO)
    .gte("data_lancamento", inicio)
    .lt("data_lancamento", fim)
    .order("data_lancamento", { ascending: true });

  if (error) {
    console.error("Erro do Supabase ao listar transacoes:", error);
    return res.status(500).json({ erro: "nao_foi_possivel_listar_transacoes" });
  }

  const centavos = { entrada: 0, saida: 0 };
  for (const lancamento of data) {
    if (lancamento.tipo in centavos) {
      centavos[lancamento.tipo] += emCentavos(lancamento.valor);
    }
  }

  res.status(200).json({
    mes,
    usuario_id: USUARIO_ID_PADRAO,
    lancamentos: data,
    totais: {
      entrada: centavos.entrada / 100,
      saida: centavos.saida / 100,
    },
  });
});

// O Tally manda os campos como lista: [{ key, label, type, value }, ...].
// Procura pelo rotulo da pergunta no formulario.
function campoTally(fields, label) {
  if (!Array.isArray(fields)) return undefined;
  return fields.find((campo) => campo && campo.label === label);
}

// Dropdown: value traz o id da opcao escolhida; o texto fica em options.
// "Entrada" -> "entrada" | "Saída" -> "saida". Outro valor -> null
function converterTipoTally(campo) {
  if (!campo || !Array.isArray(campo.value) || !Array.isArray(campo.options)) {
    return null;
  }
  const opcao = campo.options.find((o) => o.id === campo.value[0]);
  if (!opcao || typeof opcao.text !== "string") return null;
  const texto = opcao.text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .toLowerCase();
  return texto === "entrada" || texto === "saida" ? texto : null;
}

// O formulario nao tem data: usa o dia do envio no horario de Brasilia.
// "2026-12-02T00:50:44.000Z" -> "2026-12-01" (21:50 do dia 1 em Brasilia)
function dataDoEnvio(createdAt) {
  const momento = new Date(createdAt);
  if (typeof createdAt !== "string" || Number.isNaN(momento.getTime())) {
    return null;
  }
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
  }).format(momento);
}

app.post("/webhooks/tally", async (req, res) => {
  const { submissionId, createdAt, fields } =
    (req.body && req.body.data) || {};

  const tipo = converterTipoTally(campoTally(fields, "Tipo de lançamento"));
  const campoValor = campoTally(fields, "Valor");
  const valor = campoValor ? campoValor.value : undefined;
  const campoDescricao = campoTally(fields, "Descrição");
  const descricao = campoDescricao ? campoDescricao.value : undefined;
  const dataLancamento = dataDoEnvio(createdAt);

  const erros = [];
  if (!estaPreenchido(submissionId)) erros.push("submissionId");
  if (tipo === null) erros.push("tipo");
  if (typeof valor !== "number" || !Number.isFinite(valor) || valor <= 0) {
    erros.push("valor");
  }
  if (dataLancamento === null) erros.push("createdAt");
  if (!estaPreenchido(descricao)) erros.push("descricao");

  if (erros.length > 0) {
    return res.status(400).json({ erros });
  }

  // ignoreDuplicates = ON CONFLICT DO NOTHING: o banco decide sozinho, numa
  // unica operacao, se o submissionId ja existe. Se ja existir, nada e
  // gravado e o select devolve lista vazia.
  const { data, error } = await supabase
    .from("lancamentos")
    .upsert(
      {
        usuario_id: 1,
        conta_id: 1,
        categoria_id: 1,
        tipo,
        valor,
        data_lancamento: dataLancamento,
        descricao: descricao.trim(),
        submissao_tally: submissionId.trim(),
      },
      { onConflict: "submissao_tally", ignoreDuplicates: true }
    )
    .select("lancamento_id");

  if (error) {
    console.error("Erro do Supabase no webhook do Tally:", error);
    return res.status(500).json({ erro: "nao_foi_possivel_salvar_lancamento" });
  }

  res.status(201).json({ duplicado: data.length === 0 });
});

// Rota inexistente: 404 em JSON em vez da pagina HTML padrao
app.use((req, res) => {
  res.status(404).json({ erro: "rota_nao_encontrada" });
});

// Tratador final: sempre JSON, sem pilha de erro nem caminhos do servidor
app.use((err, req, res, next) => {
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ erro: "json_invalido" });
  }
  if (err.type === "entity.too.large") {
    return res.status(413).json({ erro: "corpo_muito_grande" });
  }
  console.error("Erro inesperado:", err);
  res.status(500).json({ erro: "erro_interno" });
});

app.listen(PORTA, () => {
  console.log(`financas-claudia ouvindo na porta ${PORTA}`);
});
