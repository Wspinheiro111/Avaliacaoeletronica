# Encerramento da fase 1 — W9 Avaliação Eletrônica

Estado: integração em preparação; não homologado, não fazer deploy nem merge na main.

## Ordem de trabalho
1. Incorporar o Incremento 18 em área isolada de integração, sem sobrescrever o sistema existente. Conferir o diff e o motor de cálculo da main; recuperar e executar a suíte original. Não publicar planilhas, catálogos privados, dados reais, credenciais, bancos ou chaves.
2. Somente depois de confirmar o SHA da base integrada, criar três branches a partir desse SHA:
   - w9/fase1-infra: PostgreSQL real, transações, concorrência, recuperação, sincronização offline, CI e lockfile. Responsável sugerido: Codex.
   - w9/fase1-regulamentos: regras versionadas, impressão oficial, assinatura/QR, configuração de soma/média e precisão. Responsável sugerido: Claude Code. Não modificar fórmulas sem autorização específica; não inventar pesos ou regras ausentes.
   - w9/fase1-qualidade: auditoria, regressão, testes de segurança, isolamento, simulação e critérios de aceite. Responsável sugerido: ChatGPT.
3. Integrar por PRs pequenos e auditados contra w9/fase1-integracao. Mudanças compartilhadas devem ser coordenadas; nenhuma equipe altera o motor sem autorização.
4. Antes de abrir cada PR, executar auditoria profunda, corrigir P1/P2 e anexar evidências sintéticas. Testes reais em PostgreSQL e navegador, tablets, impressão e regulamentos são requisitos de liberação. Revisão independente antes de merge final.

Fase 2 e WhatsApp fora do escopo. Nenhum custo ou infraestrutura paga autorizados por este documento.
