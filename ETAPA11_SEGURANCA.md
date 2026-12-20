# Etapa 11 — Segurança/RLS (branch etapa-11-seguranca)
Auditoria: login próprio users/admins (senha texto puro em users, policy
acesso_total_anon), sigea-auth em Firebase, perfis_usuarios criada vazia,
210/229 usuários sem e-mail. Identidade central Supabase Auth NÃO ativa:
policies por auth.uid() preparadas, NÃO habilitadas. Bloqueio: migração de
identidade (e-mails) antes de RLS de produção. Seguro já feito: select sem
senha_hash no SIDED; corretivas 01-03 aplicadas; admins/professores via Claude.
