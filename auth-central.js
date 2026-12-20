// Cliente de sessão central SIGEA-AUTH.
// Validar identidade no Supabase Auth; permissões vêm de perfis_usuarios.
export async function sessaoCentral(supabase){const {data}=await supabase.auth.getSession();return data.session;}
