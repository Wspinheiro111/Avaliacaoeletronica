# Sincronização da fase 1 — candidato demonstrativo

Base da Frente A: 346b937ff1bf931a5e411a1ea1f8b12bec44f6. Sem alterar motor, banco histórico, PWA, fase 2 ou WhatsApp.

## Implementação
O diário imutável auditoria já é escrito na mesma transação de salvar/enviar/manifesto/classificação e constitui a origem da outbox, sem janela de perda por cópia pós-COMMIT. A projeção, sob snapshot, conserva textos e provas originais. Inclui ações de domínio e vínculos públicos de chave; não sincroniza PINs, tokens, sessões, hashes de senha ou logs de autenticação. Não exporta credenciais de usuário. O banco local continua como autoridade exclusiva de notas.

Envelope canônico com organização/evento/época, ordem contígua por fluxo, ID de auditoria crescente (lacunas globais normais), hash anterior, hash do log, versão de agregado e versão de regulamento. Verifica localmente MAC e vínculo da avaliação, preserva bytes da assinatura. Ingestão valida hash, ECDSA quando presente e identidade do snapshot; a chave HMAC local não é distribuída. A conexão dedicada de servidor é parte do perímetro de confiança.

Checkpoint separado SQLite WAL, synchronous=FULL, guarda pendência antes do transporte, confirma somente ACK exato após COMMIT remoto, revalida origem antes de repetir pendência, backoff persistente e bloqueio explícito. O diário nunca é truncado pelo ACK. Não sobrescrever ou excluir o checkpoint; incluí-lo no procedimento de backup. A ausência ou divergência exige reconciliação.

Central em schema privado w9_sync, role LOGIN dedicado por evento, RLS, cursor de autoridade e histórico append-only para runtime. Transação serializada com lock na autoridade, recusa época/regulamento incompatível, duplicata divergente, lacuna ou versão de avaliação incompatível; quarentena e bloqueio. Repetição exata retorna ACK após COMMIT. Sem last-write-wins. SQL e papel de runtime não substituem auditoria de segurança: a credencial dedicada deve permanecer exclusivamente no processo de ingestão confiável.

## Operação futura (somente homologação autorizada)
Aplicar sql/sync-central.sql exclusivamente em banco isolado; criar papel LOGIN dedicado sem superuser/BYPASSRLS/membership no proprietário; conceder sql/sync-central-permissoes.sql e cadastrar a autoridade com org, evento, época, papel, regulamento e versão, cursor inicial zero. Não expor schema pela Data API. Conferir privilégios efetivos e TLS antes de usar.
CLI: scripts/sincronizar-local.mjs iniciar|drenar|reconciliar|reconstruir. Exige W9_SYNC_DEMO=1, W9_DB_BACKEND=postgresql, W9_PG_DEMO=1, W9_DATABASE_URL local, W9_SIGNING_KEY, W9_SYNC_ORG, W9_SYNC_EVENTO, W9_SYNC_EPOCA, W9_SYNC_CURSOR privado e W9_SYNC_CENTRAL_URL com role dedicado e sslmode=verify-full. Configure segredos fora do Git e do navegador. Drenagem limitada a 100 eventos por invocação. Sem publicação automática de resultado, sem failover.

## Recuperação de checkpoint (mesma autoridade, época 1)

1. Interrompa somente o sincronizador W9; mantenha o arquivo existente, inclusive WAL/SHM, em local privado. Não apague o diário de origem. Se a origem foi restaurada, confirme o backup e a auditoria antes de qualquer escrita; nunca libere uma segunda máquina.
2. Execute `reconciliar` com a credencial dedicada, a origem íntegra e a identidade original. A operação somente leitura exige contagem, sequência, identidade, regulamento e comparação de todos os envelopes/hashes do prefixo central confirmado.
3. Se houver divergência, autoridade inativa, quarentena ou troca de época, pare. Nenhuma reconstrução, desbloqueio ou transferência automática é autorizada.
4. Somente com autorização operacional registrada, aponte W9_SYNC_CURSOR para **um novo caminho privado** e use W9_SYNC_RECONSTRUCAO_AUTORIZADA=1 com a ação `reconstruir`. Não sobrescreve o arquivo antigo. Se perder conexão, não presumir confirmação.
5. Confira o estado do novo checkpoint, reconciliar novamente e retomar `drenar` com a mesma autoridade. Os eventos ainda não confirmados permanecem no diário local; ACK perdido pode ser repetido de forma idempotente. A reconstrução não substitui backup completo da origem nem restaura rascunhos mantidos somente no tablet.

O teste de TLS em PostgreSQL 17 descartável usa uma CA de teste efêmera e verifica certificado não confiável, nome incorreto, papel dedicado, RLS e quarentena. Ele não comprova TLS do projeto Supabase remoto.

## Portões e limitações
- Executar CI real PostgreSQL descartável (origem e réplica isoladas por schema), inclusive rollback, ACK perdido, reabertura, repetição concorrente, hash, tenant, época e lacuna. Conferir logs do HEAD, não presumir sucesso.
- Validar fluxo completo com manifestos/classificações, restauração do cursor, perda de rede e divergências adicionais; revisar modelo de privilégios com agente distinto. O ensaio de origem/central no mesmo cluster não substitui teste TLS real.
- Central é log de réplica para homologação, não restauração completa do banco de negócio nem publicação oficial. Reconciliação verifica prefixo e hash; transferência de autoridade exige isolamento físico do escritor anterior, fencing local e procedimento explícito; não implementada automaticamente.
- W9 Avaliações localizado como projeto Supabase existente, ativo e sem tabelas de negócio na consulta de 05/12. Não foi alterado nem assumido como ambiente autorizado de homologação. Não criar custos nem aplicar migração remota sem isolamento confirmado e autorização.
- Regulamentos, impressão e equipamentos físicos continuam portões distintos. Fase 2 começa exclusivamente no Claude após aceite.
