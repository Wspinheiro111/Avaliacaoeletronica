# W9 Avaliação Eletrônica — candidato de integração da fase 1

Base: Incremento 18, ainda demonstrativo. Não homologado. Não fazer deploy em produção.
A área `sistema/fase1` é temporária para integração sem sobrescrever o protótipo existente.
O motor permanece byte a byte idêntico ao pacote local; conferir com a main antes de integrar.

## Testes e execução
Node 22.16.0. Neste diretório:

```sh
sha256sum -c MOTOR.sha256
npm test
python3 scripts/test-sanear-catalogo.py
```

Para ensaio local com dados sintéticos, use `node scripts/catalogo-sintetico.mjs /caminho/novo/catalogo.json`.
Consulte `src/fase1-db.js` para inicialização e `src/configuracao-banco.js` para seleção explícita do backend. Use uma chave de assinatura aleatória e um banco descartável. Nunca publique PINs, chaves, bancos ou catálogos reais.

O workflow raiz `w9-fase1-validacao.yml` contém verificações SQLite, PostgreSQL descartável e navegador. Não foi executado remotamente ainda. O driver pg está fixado, mas o lockfile ainda precisa ser gerado e auditado.

## Portões de encerramento
- Validar runtime PostgreSQL real, schema, privilégios, transações, falhas de COMMIT, carga, backup/restore e concorrência entre processos. Adaptador síncrono atual é experimental.
- Validar sincronização, reabertura offline, conflitos e revogação em tablets; confirmar envios definitivos pelo servidor.
- Validar regras versionadas por organização, pesos contextuais, soma/média por quesito, precisão e concursos separados. Nenhuma alteração de fórmula sem autorização específica.
- Validar impressão fiel ao modelo oficial, assinatura individual e QR. Não recalcular registros assinados.
- Recuperar a suíte original, rodar gabaritos privados em ambiente autorizado, simular competição, auditar isolamento, segurança e integridade. Zero P1/P2 antes de PR de entrega.
- Fase 2 e WhatsApp fora do escopo. Nenhum merge/deploy enquanto não homologado.

As fixtures desta área são sintéticas. Os documentos e testes com dados de referência privados permanecem fora da publicação. Os comentários preexistentes do motor não foram modificados para preservar seu hash.
