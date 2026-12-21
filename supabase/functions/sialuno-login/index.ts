// Edge Function SIALUNO: login em duas etapas (servidor; service_role só aqui).
// Aluno: CPF ou código de matrícula (codigo_simade) + senha = data de
// nascimento sem barras (DDMMAAAA), aceitando também a senha legada já
// existente em users.senha_hash quando ela difere do nascimento.
// Responsável: CPF próprio + senha própria. Primeiro acesso (ou recadastro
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
  const chave = await sha256(`sialuno:${tipo}:${digitos(body.login ?? body.cpf)}`);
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

  // Localiza aluno por CPF (11 dígitos) ou código de matrícula (7/8 dígitos).
  async function buscarAluno(loginBruto: unknown) {
    const d = digitos(loginBruto);
    let q = admin.from("alunos")
      .select("id,nome_completo,turma_id,escola_id,codigo_simade,data_nascimento");
    if (d.length === 11) q = q.eq("cpf", d);
    else if (d.length === 7 || d.length === 8) q = q.eq("codigo_simade", d);
    else return null;
    const { data } = await q.limit(2);
    return data && data.length === 1 ? data[0] : null;
  }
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
  const sessaoResponsavel = async (resp: { id: string; nome: string | null }) => {
    const alunos = await alunosDoResponsavel(resp.id);
    if (!alunos.length) return json({ erro: "nenhum aluno vinculado" }, 403);
    await limparFalhas();
    return json({
      usuario: {
        id: resp.id, login: null, role: "representante",
        nome: resp.nome || "Responsável",
        aluno_id: alunos[0].aluno_id, turma_id: alunos[0].turma_id,
        escola_id: alunos[0].escola_id, alunos,
      },
      alunos,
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
      if (!cpfValido(d)) return json({ erro: "CPF inválido." }, 400);
      const { data: resp } = await admin.from("responsaveis_sialuno")
        .select("id,senha_hash,recadastro_pendente").eq("cpf", d).maybeSingle();
      if (!resp || resp.recadastro_pendente || !resp.senha_hash)
        return json({ etapa: "primeiro_acesso" });
      return json({ etapa: "senha" });
    }
    return json({ erro: "tipo inválido" }, 400);
  }

  // Etapa 2: senha.
  if (acao === "entrar" && tipo === "aluno") {
    const aluno = await buscarAluno(body.login);
    if (!aluno) return falhar();
    const senhaDigitos = digitos(body.senha);
    let ok = false;
    if (aluno.data_nascimento && senhaDigitos.length === 8) {
      const [ano, mes, dia] = String(aluno.data_nascimento).split("-");
      ok = senhaDigitos === `${dia}${mes}${ano}`;
    }
    if (!ok) {
      // Preserva a senha legada de quem já tinha outra (2 casos conferidos).
      const { data: legado } = await admin.from("users").select("id")
        .eq("role", "aluno").eq("aluno_id", aluno.id).limit(1).maybeSingle();
      if (legado) {
        const { data } = await admin.rpc("verificar_senha_legado",
          { p_usuario_id: legado.id, p_senha: String(body.senha ?? "") });
        ok = data === true;
      }
    }
    if (!ok) return falhar();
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
    const d = digitos(body.cpf ?? body.login);
    const { data: resp } = await admin.from("responsaveis_sialuno")
      .select("id,nome,senha_hash,recadastro_pendente").eq("cpf", d).maybeSingle();
    if (!resp || resp.recadastro_pendente || !(await confereSenha(String(body.senha ?? ""), resp.senha_hash)))
      return falhar();
    return sessaoResponsavel(resp);
  }

  // Primeiro acesso / recadastro do responsável.
  if (acao === "primeiro_acesso" && tipo === "responsavel") {
    const cpf = digitos(body.cpf ?? body.login);
    if (!cpfValido(cpf)) return json({ erro: "CPF inválido." }, 400);
    const novaSenha = String(body.nova_senha ?? "");
    if (novaSenha.length < 8 || !/[A-Za-z]/.test(novaSenha) || !/[0-9]/.test(novaSenha))
      return json({ erro: "A senha precisa ter pelo menos 8 caracteres, com letra e número." }, 400);
    const { data: existente } = await admin.from("responsaveis_sialuno")
      .select("id,senha_hash,recadastro_pendente").eq("cpf", cpf).maybeSingle();
    if (existente && existente.senha_hash && !existente.recadastro_pendente)
      return json({ erro: "Este CPF já tem senha. Volte e entre com a senha." }, 409);
    const filho = await buscarAluno(body.filho_login);
    const nascDigitos = digitos(body.filho_nascimento);
    let filhoOk = false;
    if (filho && filho.data_nascimento && nascDigitos.length === 8) {
      const [ano, mes, dia] = String(filho.data_nascimento).split("-");
      filhoOk = nascDigitos === `${dia}${mes}${ano}` &&
        normNome(body.filho_nome) === normNome(filho.nome_completo);
    }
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
    return sessaoResponsavel({ id: respId, nome: null });
  }

  // Vincular outro filho (responsável já cadastrado, confere a senha atual).
  if (acao === "vincular_filho" && tipo === "responsavel") {
    const cpf = digitos(body.cpf ?? body.login);
    const { data: resp } = await admin.from("responsaveis_sialuno")
      .select("id,nome,senha_hash,recadastro_pendente").eq("cpf", cpf).maybeSingle();
    if (!resp || resp.recadastro_pendente || !(await confereSenha(String(body.senha ?? ""), resp.senha_hash)))
      return falhar();
    const filho = await buscarAluno(body.filho_login);
    const nascDigitos = digitos(body.filho_nascimento);
    let filhoOk = false;
    if (filho && filho.data_nascimento && nascDigitos.length === 8) {
      const [ano, mes, dia] = String(filho.data_nascimento).split("-");
      filhoOk = nascDigitos === `${dia}${mes}${ano}` &&
        normNome(body.filho_nome) === normNome(filho.nome_completo);
    }
    if (!filhoOk) return falhar("Dados do aluno não conferem.");
    await admin.from("responsavel_alunos_sialuno")
      .upsert({ responsavel_id: resp.id, aluno_id: filho!.id },
        { onConflict: "responsavel_id,aluno_id", ignoreDuplicates: true });
    return sessaoResponsavel(resp);
  }

  return json({ erro: "ação inválida" }, 400);
});
