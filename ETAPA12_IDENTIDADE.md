# Etapa 12 — Migração de identidade (branch etapa-12-identidade)
Usuários: 229 (186 alunos,25 prof,9 repres,5 secretaria,2 diretores,1 admin,
1 prof_individual); 19 com e-mail, 210 sem; 13 já no Supabase Auth.
Aptos imediatos: no máximo 19 (conferir duplicidade). Pendentes: 210.
Estratégia sem inventar e-mail: ativação individual pela secretaria —
usuário informa e-mail próprio + código de ativação presencial/administrativo,
convite Supabase Auth, vínculo em perfis_usuarios por usuario_legado_id,
senha nova definida pelo usuário (nunca copiar texto puro). Firebase e login
legado mantidos até validação. RLS produção não habilitado nesta etapa.
Rollback: desligar auth central, voltar login legado/Firebase.
