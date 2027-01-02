// Edge Function SIALUNO: login em duas etapas (servidor; service_role só aqui).
// Aluno: CPF ou código de matrícula (codigo_simade) + senha = data de
// nascimento sem barras (DDMMAAAA), aceitando também a senha legada já
// existente em users.senha_hash quando ela difere do nascimento.
// Responsável: CPF próprio ou e-mail (o mesmo do Cadastro Escolar, gravado
// em responsaveis_sialuno.email) + senha própria (PBKDF2, sem duplicar
// conta). A sessão traz as solicitações do Cadastro Escolar do responsável
// (por responsavel_id/e-mail/CPF da filiação), mesmo sem aluno vinculado.
// Primeiro acesso (ou recadastro
// pendente marcado pela secretaria no futuro) confirma CPF/matrícula, nome
// e data de nascimento de um filho antes de criar a senha.
// Nunca devolve dados de terceiros; 3 falhas bloqueiam por 1 minuto.
import { createClient } from "jsr:@supabase/supabase-js@2";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => Response.json(b, { status: s, headers: cors });
const digitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const normNome = (v: unknown) =>
  String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toUpperCase().replace(/\s+/g, " ").trim();
const normEmail = (v: unknown) => String(v ?? "").trim().toLowerCase();
const emailValido = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
const semAcento = (v: unknown) =>
  String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
// Situação gravada -> rótulo mostrado ao responsável no acompanhamento.
function traduzirStatus(v: unknown): string {
  const t = semAcento(v);
  if (!t || t.includes("pendente") || t.includes("aguardando") || t === "recebida" || t === "criada")
    return "Pendente de análise";
  if (t.includes("analise") || t.includes("analisando")) return "Em análise";
  if (t.includes("aprovad") || t.includes("deferid") || t.includes("matriculad")) return "Aprovado";
  if (t.includes("reprovad") || t.includes("rejeitad") || t.includes("indeferid") || t.includes("negad"))
    return "Reprovado";
  if (t.includes("presencial") || t.includes("comparecer")) return "Comparecer presencialmente";
  if (t.includes("correcao") || t.includes("corrigir") || t.includes("complement")) return "Correção";
  return String(v ?? "").trim() || "Pendente de análise";
}
const progressoStatus = (status: string) =>
  status === "Aprovado" || status === "Reprovado" ? 100
  : status === "Correção" || status === "Comparecer presencialmente" ? 75
  : status === "Em análise" ? 50 : 25;
function cpfValido(cpf: string) {
  if (!/^[0-9]{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
  for (const t of [9, 10]) {
    let soma = 0;
    for (let i = 0; i < t; i++) soma += Number(cpf[i]) * (t + 1 - i);
    if ((soma * 10) % 11 % 10 !== Number(cpf[t])) return false;
  }
  return true;
}
async function sha256(v: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
// Senha do responsável: PBKDF2-SHA256, formato pbkdf2$iter$salt$hash (base64).
async function hashSenha(senha: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(senha), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 210000, hash: "SHA-256" }, key, 256);
  const b64 = (a: Uint8Array) => btoa(String.fromCharCode(...a));
  return `pbkdf2$210000$${b64(salt)}$${b64(new Uint8Array(bits))}`;
}
async function confereSenha(senha: string, gravado: string | null) {
  if (!gravado) return false;
  const [, iter, saltB64, hashB64] = gravado.split("$");
  if (!iter || !saltB64 || !hashB64) return false;
  const salt = Uint8Array.from(atob(saltB64), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(senha), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: Number(iter), hash: "SHA-256" }, key, 256));
  const esperado = Uint8Array.from(atob(hashB64), (c) => c.charCodeAt(0));
  if (bits.length !== esperado.length) return false;
  let diff = 0;
  for (let i = 0; i < bits.length; i++) diff |= bits[i] ^ esperado[i];
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const body = await req.json().catch(() => ({}));
  const acao = String(body.acao ?? "");
  const tipo = String(body.tipo ?? "");

  // Limite: 3 falhas = 1 minuto (mesma regra do SIGEIA-AUTH).
  const loginBruto = String(body.login ?? body.cpf ?? body.responsavel_id ?? "").trim();
  const chaveLogin = loginBruto.includes("@") ? normEmail(loginBruto) : digitos(loginBruto);
  const chave = await sha256(`sialuno:${tipo}:${chaveLogin}`);
  const { data: tentativa } = await admin.from("tentativas_login")
    .select("bloqueado_ate").eq("cpf_hash", chave).maybeSingle();
  if (tentativa?.bloqueado_ate && new Date(tentativa.bloqueado_ate).getTime() > Date.now()) {
    const restante = Math.max(1, Math.ceil((new Date(tentativa.bloqueado_ate).getTime() - Date.now()) / 1000));
    return json({ erro: "bloqueado", retry_after_seconds: restante }, 429);
  }
  const falhar = async (msg = "credenciais inválidas") => {
    const { data } = await admin.rpc("registrar_falha_login", { p_cpf_hash: chave });
    const row = Array.isArray(data) ? data[0] : data;
    if (row?.bloqueado_ate && new Date(row.bloqueado_ate).getTime() > Date.now()) {
      const restante = Math.max(1, Math.ceil((new Date(row.bloqueado_ate).getTime() - Date.now()) / 1000));
      return json({ erro: "bloqueado", retry_after_seconds: restante }, 429);
    }
    return json({ erro: msg }, 401);
  };
  const limparFalhas = () => admin.from("tentativas_login").delete().eq("cpf_hash", chave);

  // Localiza alunos por CPF (11 dígitos) ou código de matrícula (7/8
  // dígitos). O CPF gravado pode estar com máscara (000.000.000-00) ou só
  // dígitos: aceita os dois formatos. Pode voltar mais de um candidato
  // (CPF repetido no cadastro); quem chama confere nascimento/nome.
  const mascaraCpf = (d: string) =>
    `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  async function buscarAlunos(loginBruto: unknown) {
    const d = digitos(loginBruto);
    let q = admin.from("alunos")
      .select("id,nome_completo,turma_id,escola_id,codigo_simade,data_nascimento");
    if (d.length === 11) q = q.in("cpf", [d, mascaraCpf(d)]);
    else if (d.length === 7 || d.length === 8) q = q.eq("codigo_simade", d);
    else return [];
    const { data } = await q.limit(5);
    return data ?? [];
  }
  const nascimentoDigitos = (a: { data_nascimento?: string | null }) => {
    if (!a?.data_nascimento) return "";
    const [ano, mes, dia] = String(a.data_nascimento).split("-");
    return dia && mes && ano ? `${dia}${mes}${ano}` : "";
  };
  async function alunosDoResponsavel(responsavelId: string) {
    const { data: vinculos } = await admin.from("responsavel_alunos_sialuno")
      .select("aluno_id").eq("responsavel_id", responsavelId);
    const ids = (vinculos ?? []).map((v) => v.aluno_id);
    if (!ids.length) return [];
    const { data: alunos } = await admin.from("alunos")
      .select("id,nome_completo,turma_id,escola_id,codigo_simade").in("id", ids);
    const turmaIds = [...new Set((alunos ?? []).map((a) => a.turma_id).filter(Boolean))];
    const { data: turmas } = turmaIds.length
      ? await admin.from("turmas").select("id,nome,turno").in("id", turmaIds)
      : { data: [] };
    const turmaNome = new Map((turmas ?? []).map((t) => [t.id, [t.nome, t.turno].filter(Boolean).join(" · ")]));
    return (alunos ?? []).map((a) => ({
      aluno_id: a.id, nome: a.nome_completo, turma_id: a.turma_id,
      escola_id: a.escola_id, turma: turmaNome.get(a.turma_id) ?? null,
    })).sort((x, y) => x.nome.localeCompare(y.nome));
  }
  type Resp = {
    id: string; nome: string | null; cpf?: string | null;
    email?: string | null; senha_hash?: string | null;
    recadastro_pendente?: boolean | null;
  };
  // Busca o responsável por e-mail (Cadastro Escolar) ou CPF, sem duplicar
  // conta. A coluna email pode ainda não existir em ambientes antigos:
  // nesse caso a busca por CPF continua funcionando sem ela.
  async function buscarResponsavel(login: unknown): Promise<Resp | null> {
    const bruto = String(login ?? "").trim();
    const colsComEmail = "id,nome,cpf,email,senha_hash,recadastro_pendente";
    const colsSemEmail = "id,nome,cpf,senha_hash,recadastro_pendente";
    if (bruto.includes("@")) {
      const email = normEmail(bruto);
      if (!emailValido(email)) return null;
      const { data, error } = await admin.from("responsaveis_sialuno")
        .select(colsComEmail).ilike("email", email).limit(5);
      if (error || !data?.length) return null;
      return (data.find((r) => r.senha_hash) ?? data[0]) as Resp;
    }
    const cpf = digitos(bruto);
    if (!cpfValido(cpf)) return null;
    const comEmail = await admin.from("responsaveis_sialuno")
      .select(colsComEmail).eq("cpf", cpf).maybeSingle();
    if (!comEmail.error) return (comEmail.data as Resp) ?? null;
    const semEmail = await admin.from("responsaveis_sialuno")
      .select(colsSemEmail).eq("cpf", cpf).maybeSingle();
    return (semEmail.data as Resp) ?? null;
  }
  async function buscarResponsavelPorId(id: string): Promise<Resp | null> {
    const comEmail = await admin.from("responsaveis_sialuno")
      .select("id,nome,cpf,email,senha_hash,recadastro_pendente")
      .eq("id", id).maybeSingle();
    if (!comEmail.error) return (comEmail.data as Resp) ?? null;
    const semEmail = await admin.from("responsaveis_sialuno")
      .select("id,nome,cpf,senha_hash,recadastro_pendente")
      .eq("id", id).maybeSingle();
    return (semEmail.data as Resp) ?? null;
  }
  // Token curto (12h) só para atualizar o acompanhamento ao entrar no
  // painel, sem guardar a senha no aparelho. Assinado com a service_role.
  const b64url = (a: Uint8Array) =>
    btoa(String.fromCharCode(...a)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  async function assinarAcompanhamento(respId: string) {
    const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
    const payload = `${respId}.${exp}`;
    const key = await crypto.subtle.importKey("raw",
      new TextEncoder().encode(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!),
      { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
    return `${payload}.${b64url(sig)}`;
  }
  async function conferirAcompanhamento(respId: string, token: string) {
    const partes = String(token ?? "").split(".");
    if (partes.length !== 3 || partes[0] !== respId) return false;
    if (!Number(partes[1]) || Number(partes[1]) < Math.floor(Date.now() / 1000)) return false;
    const key = await crypto.subtle.importKey("raw",
      new TextEncoder().encode(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!),
      { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key,
      new TextEncoder().encode(`${partes[0]}.${partes[1]}`)));
    const recebido = partes[2];
    const calculado = b64url(sig);
    if (recebido.length !== calculado.length) return false;
    let diff = 0;
    for (let i = 0; i < calculado.length; i++) diff |= recebido.charCodeAt(i) ^ calculado.charCodeAt(i);
    return diff === 0;
  }
  // Solicitações do Cadastro Escolar deste responsável: por
  // responsavel_id, por e-mail (coluna ou dentro de dados) ou pelo CPF
  // da filiação. Colunas opcionais que não existirem são ignoradas.
  async function solicitacoesDoResponsavel(resp: Resp) {
    const email = normEmail(resp.email);
    const cpf = digitos(resp.cpf);
    // deno-lint-ignore no-explicit-any
    const tentativas: Array<PromiseLike<any>> = [];
    const base = () => admin.from("cadastro_escolar_solicitacoes")
      .select("*").order("criado_em", { ascending: false }).limit(50);
    tentativas.push(base().eq("responsavel_id", resp.id));
    if (emailValido(email)) {
      tentativas.push(base().ilike("email", email));
      tentativas.push(base().ilike("responsavel_email", email));
      for (const caminho of ["dados->>email", "dados->responsavel->>email",
        "dados->filiacao1->>email", "dados->filiacao2->>email"]) {
        tentativas.push(base().filter(caminho, "ilike", email));
      }
    }
    if (cpfValido(cpf)) {
      for (const caminho of ["dados->responsavel->>cpf",
        "dados->filiacao1->>cpf", "dados->filiacao2->>cpf"]) {
        tentativas.push(base().filter(caminho, "eq", cpf));
      }
    }
    const resultados = await Promise.allSettled(tentativas);
    // deno-lint-ignore no-explicit-any
    const porId = new Map<string, any>();
    for (const r of resultados) {
      if (r.status !== "fulfilled" || r.value.error || !Array.isArray(r.value.data)) continue;
      for (const row of r.value.data) if (row?.id) porId.set(row.id, row);
    }
    const rows = [...porId.values()]
      .sort((a, b) => String(b.criado_em ?? "").localeCompare(String(a.criado_em ?? "")));
    const escolaIds = [...new Set(rows.map((r) => r.escola_id).filter(Boolean))];
    const { data: escolas } = escolaIds.length
      ? await admin.from("escolas").select("id,nome").in("id", escolaIds)
      : { data: [] };
    const escolaNome = new Map((escolas ?? []).map((e) => [e.id, e.nome]));
    return rows.map((r) => {
      const dados = (r.dados && typeof r.dados === "object") ? r.dados : {};
      const status = traduzirStatus(r.situacao ?? r.status ?? dados.situacao);
      const historicoBruto = Array.isArray(r.historico) ? r.historico : [];
      const historico = historicoBruto.slice(-12).map((h: Record<string, unknown>) => {
        const item = (h && typeof h === "object") ? h : {};
        const bruto = item.situacao ?? item.status ?? item.acao ?? item.titulo;
        const titulo = item.situacao || item.status
          ? traduzirStatus(bruto)
          : semAcento(bruto).includes("criad") || semAcento(bruto).includes("recebid")
            ? "Solicitação recebida"
            : traduzirStatus(bruto) !== "Pendente de análise" || !bruto
              ? traduzirStatus(bruto)
              : String(bruto).slice(0, 80);
        return {
          data: item.em ?? item.data ?? item.criado_em ?? item.quando ?? null,
          titulo,
          descricao: String(item.motivo ?? item.descricao ?? item.observacao ?? "").slice(0, 300) || null,
        };
      });
      return {
        id: r.id,
        protocolo: r.protocolo ?? dados.protocolo ??
          `CE-${r.ano_letivo ?? ""}-${String(r.id).slice(0, 8).toUpperCase()}`,
        escola: escolaNome.get(r.escola_id) ?? dados.escola ?? dados.escolaNome ?? null,
        escola_id: r.escola_id ?? null,
        ano_letivo: r.ano_letivo ?? dados.anoLetivo ?? null,
        aluno: dados.nomeCompleto ?? dados.nome_completo ?? dados.aluno ?? r.aluno_nome ?? null,
        etapa: dados.etapaEnsino ?? dados.etapa_ensino ?? dados.etapaAgregada ?? dados.etapa ?? null,
        turno: dados.turno ?? null,
        status,
        progresso: progressoStatus(status),
        motivo: r.motivo_analise ?? r.motivo ?? dados.motivo ?? null,
        criado_em: r.criado_em ?? null,
        atualizado_em: r.atualizado_em ?? r.analisado_em ?? null,
        historico,
      };
    });
  }
  const sessaoResponsavel = async (resp: Resp) => {
    const [alunos, solicitacoes] = await Promise.all([
      alunosDoResponsavel(resp.id),
      solicitacoesDoResponsavel(resp),
    ]);
    // Sem aluno vinculado, a sessão vale se houver solicitação do
    // Cadastro Escolar para acompanhar.
    if (!alunos.length && !solicitacoes.length)
      return json({ erro: "nenhum aluno vinculado e nenhuma solicitação de Cadastro Escolar encontrada para este acesso" }, 403);
    await limparFalhas();
    const acompanhamento_token = await assinarAcompanhamento(resp.id);
    return json({
      usuario: {
        id: resp.id, login: resp.email ?? null, role: "representante",
        nome: resp.nome || "Responsável",
        email: resp.email ?? null,
        aluno_id: alunos[0]?.aluno_id ?? null,
        turma_id: alunos[0]?.turma_id ?? null,
        escola_id: alunos[0]?.escola_id ?? solicitacoes[0]?.escola_id ?? null,
        alunos, solicitacoes_cadastro: solicitacoes, acompanhamento_token,
      },
      alunos,
      solicitacoes_cadastro: solicitacoes,
      acompanhamento_token,
    });
  };

  // Etapa 1: identificar (login -> próximo).
  if (acao === "identificar") {
    const d = digitos(body.login);
    if (tipo === "aluno") {
      if (![7, 8, 11].includes(d.length))
        return json({ erro: "Informe o CPF ou o código de matrícula." }, 400);
      if (d.length === 11 && !cpfValido(d))
        return json({ erro: "CPF inválido." }, 400);
      // Não revela se o aluno existe: a conferência é na etapa da senha.
      return json({ etapa: "senha" });
    }
    if (tipo === "responsavel") {
      const bruto = String(body.login ?? "").trim();
      if (bruto.includes("@")) {
        if (!emailValido(normEmail(bruto)))
          return json({ erro: "E-mail inválido. Confira o e-mail usado no Cadastro Escolar." }, 400);
        const resp = await buscarResponsavel(bruto);
        if (!resp)
          return json({ erro: "E-mail não encontrado. Use o mesmo e-mail e a mesma senha criados no Cadastro Escolar, ou entre com seu CPF." }, 404);
        if (resp.recadastro_pendente || !resp.senha_hash)
          return json({ erro: "Este acesso ainda não tem senha. Entre com seu CPF para fazer o primeiro acesso ou procure a secretaria da escola." }, 409);
        return json({ etapa: "senha" });
      }
      if (!cpfValido(d)) return json({ erro: "Informe seu CPF ou o e-mail usado no Cadastro Escolar." }, 400);
      const resp = await buscarResponsavel(d);
      if (!resp || resp.recadastro_pendente || !resp.senha_hash)
        return json({ etapa: "primeiro_acesso" });
      return json({ etapa: "senha" });
    }
    return json({ erro: "tipo inválido" }, 400);
  }

  // Etapa 2: senha.
  if (acao === "entrar" && tipo === "aluno") {
    const candidatos = await buscarAlunos(body.login);
    if (!candidatos.length) return falhar();
    const senhaDigitos = digitos(body.senha);
    let aluno = senhaDigitos.length === 8
      ? candidatos.find((a) => nascimentoDigitos(a) === senhaDigitos)
      : undefined;
    if (!aluno) {
      // Preserva a senha legada de quem já tinha outra (2 casos conferidos).
      for (const cand of candidatos) {
        const { data: legado } = await admin.from("users").select("id")
          .eq("role", "aluno").eq("aluno_id", cand.id).limit(1).maybeSingle();
        if (!legado) continue;
        const { data } = await admin.rpc("verificar_senha_legado",
          { p_usuario_id: legado.id, p_senha: String(body.senha ?? "") });
        if (data === true) { aluno = cand; break; }
      }
    }
    if (!aluno) return falhar();
    await limparFalhas();
    const usuario = {
      id: aluno.id, login: aluno.codigo_simade, role: "aluno",
      nome: aluno.nome_completo, aluno_id: aluno.id,
      turma_id: aluno.turma_id, escola_id: aluno.escola_id,
      alunos: [{
        aluno_id: aluno.id, nome: aluno.nome_completo,
        turma_id: aluno.turma_id, escola_id: aluno.escola_id, turma: null,
      }],
    };
    return json({ usuario, alunos: usuario.alunos });
  }
  if (acao === "entrar" && tipo === "responsavel") {
    // Aceita CPF ou o e-mail do Cadastro Escolar, com a mesma senha
    // (PBKDF2 em responsaveis_sialuno.senha_hash, conta única).
    const resp = await buscarResponsavel(body.login ?? body.cpf ?? body.email);
    if (!resp || resp.recadastro_pendente || !(await confereSenha(String(body.senha ?? ""), resp.senha_hash ?? null)))
      return falhar();
    return sessaoResponsavel(resp);
  }

  // Atualiza o acompanhamento ao entrar no painel (token da sessão).
  if (acao === "acompanhar_cadastro" && tipo === "responsavel") {
    const respId = String(body.responsavel_id ?? "");
    if (!respId || !(await conferirAcompanhamento(respId, String(body.token ?? ""))))
      return json({ erro: "sessão expirada. Entre novamente para atualizar." }, 401);
    const resp = await buscarResponsavelPorId(respId);
    if (!resp) return json({ erro: "responsável não encontrado" }, 404);
    return json({
      solicitacoes_cadastro: await solicitacoesDoResponsavel(resp),
      acompanhamento_token: await assinarAcompanhamento(resp.id),
    });
  }

  // Primeiro acesso / recadastro do responsável.
  if (acao === "primeiro_acesso" && tipo === "responsavel") {
    const cpf = digitos(body.cpf ?? body.login);
    if (!cpfValido(cpf)) return json({ erro: "CPF inválido." }, 400);
    const novaSenha = String(body.nova_senha ?? "");
    if (novaSenha.length < 8 || !/[A-Za-z]/.test(novaSenha) || !/[0-9]/.test(novaSenha))
      return json({ erro: "A senha precisa ter pelo menos 8 caracteres, com letra e número." }, 400);
    const existente = await buscarResponsavel(cpf);
    if (existente && existente.senha_hash && !existente.recadastro_pendente)
      return json({ erro: "Este CPF já tem senha. Volte e entre com a senha." }, 409);
    const nascDigitos = digitos(body.filho_nascimento);
    const filho = (await buscarAlunos(body.filho_login)).find((a) =>
      nascDigitos.length === 8 && nascimentoDigitos(a) === nascDigitos &&
      normNome(body.filho_nome) === normNome(a.nome_completo));
    const filhoOk = !!filho;
    if (!filhoOk) return falhar("Dados do aluno não conferem.");
    const senha_hash = await hashSenha(novaSenha);
    let respId = existente?.id;
    if (respId) {
      const { error } = await admin.from("responsaveis_sialuno")
        .update({ senha_hash, recadastro_pendente: false, atualizado_em: new Date().toISOString() })
        .eq("id", respId);
      if (error) return json({ erro: "não foi possível criar a senha" }, 500);
    } else {
      const { data: novo, error } = await admin.from("responsaveis_sialuno")
        .insert({ cpf, senha_hash, recadastro_pendente: false })
        .select("id").single();
      if (error || !novo) return json({ erro: "não foi possível criar a senha" }, 500);
      respId = novo.id;
    }
    await admin.from("responsavel_alunos_sialuno")
      .upsert({ responsavel_id: respId, aluno_id: filho!.id },
        { onConflict: "responsavel_id,aluno_id", ignoreDuplicates: true });
    return sessaoResponsavel({
      id: respId, nome: existente?.nome ?? null, cpf,
      email: existente?.email ?? null,
    });
  }

  // Vincular outro filho (responsável já cadastrado, confere a senha atual).
  if (acao === "vincular_filho" && tipo === "responsavel") {
    const resp = await buscarResponsavel(body.login ?? body.cpf ?? body.email);
    if (!resp || resp.recadastro_pendente || !(await confereSenha(String(body.senha ?? ""), resp.senha_hash ?? null)))
      return falhar();
    const nascDigitos = digitos(body.filho_nascimento);
    const filho = (await buscarAlunos(body.filho_login)).find((a) =>
      nascDigitos.length === 8 && nascimentoDigitos(a) === nascDigitos &&
      normNome(body.filho_nome) === normNome(a.nome_completo));
    const filhoOk = !!filho;
    if (!filhoOk) return falhar("Dados do aluno não conferem.");
    await admin.from("responsavel_alunos_sialuno")
      .upsert({ responsavel_id: resp.id, aluno_id: filho!.id },
        { onConflict: "responsavel_id,aluno_id", ignoreDuplicates: true });
    return sessaoResponsavel(resp);
  }

  return json({ erro: "ação inválida" }, 400);
});
