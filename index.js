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
    console.error("Erro do Supabase ao inserir lancamento:", error);
    return res.status(500).json({ erro: error.message });
  }

  res.status(201).json({ lancamento_id: data.lancamento_id });
});

// JSON malformado no corpo: responde 400 em JSON em vez da pagina HTML padrao
app.use((err, req, res, next) => {
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ erro: "json_invalido" });
  }
  next(err);
});

app.listen(PORTA, () => {
  console.log(`financas-claudia ouvindo na porta ${PORTA}`);
});
