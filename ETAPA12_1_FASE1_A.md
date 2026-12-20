# Etapa 12.1 — Fase 1 + Caminho A (autorizado 20/12/2026)
Fase 1: hash bcrypt (crypt/gen_salt bf), compatibilidade temporária com login
legado, nenhuma senha exposta. SQL preparado p/ Claude, NÃO executado aqui.
Fase 2 A: ativação individual por código da secretaria, e-mail próprio do
usuário verificado por Magic Link/código, vínculo ao legado, sem e-mail
sintético. Restrições: sem SQL automático, sem contas/convites em massa,
sem RLS produção, 6 e-mails compartilhados e 2 professores sem resolver.
Testes reais pendentes — etapa NÃO concluída.
