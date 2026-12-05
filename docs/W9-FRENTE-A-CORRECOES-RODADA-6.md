# W9 — Frente A — Rodada 6
Base: 1787614563283d1487912fea631335b594c02c92.

CI anterior 47521699672: SQLite e PostgreSQL aprovados, inclusive durabilidade, Chromium integrado ao supervisor, 90 assinaturas e restauração. Job navegador interrompido em e2e-rascunhos.py:110 pela mensagem divergente de conflito. Não certifica os passos posteriores.

P3-03: fábrica de erro W9_RASCUNHO_CONFLITO compartilhada por descarte, revisão e persistência; código visível no estado local, bloqueio ao detectar conflito e preservação da cópia. Cache estático versionado. Regressão aguarda COMMIT da aba A, verifica alteração da revisão e cifra, rejeita gravação e descarte da aba B, espera a resposta específica do descarte, compara diretamente o IndexedDB antes e depois e reabre a ficha vencedora. Workflow repete o cenário três vezes, sem ignorar falhas, e mantém as demais regressões.

## Portões
- CI deste HEAD e revisão por agente distinto do implementador: pendentes até evidência.
- PR #1 é somente Frente A; w9/fase1-regulamentos e w9/fase1-qualidade ainda exigem verificação e integração.
- ADR 001: outbox/ingestão e homologação Supabase isolada ainda não concluídas; tablets físicos, regulamentos/ impressão oficial e gabaritos privados, RPO/RTO e fencing exigem validação específica.
- Não declarar fase 1 completa ou iniciar fase 2 até os portões aplicáveis. Sem merge, deploy, gastos, dados privados ou mudança do motor.
