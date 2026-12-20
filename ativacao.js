// Fluxo de ativação Etapa 12.1 — estrutura, sem service_role no navegador.
// Secretaria gera código individual (hash no banco, uso único, expira);
// usuário informa e-mail próprio, valida código, Supabase Auth cria/vincula
// identidade, perfis_usuarios liga auth_uid ao usuario_legado_id, senha nova
// definida pelo usuário. Backend (Edge Function) valida o código.
export async function ativarConta({codigo,email,supabase}){
  const {data,error}=await supabase.functions.invoke('ativar-conta',{body:{codigo,email}});
  if(error) throw error; return data;
}
