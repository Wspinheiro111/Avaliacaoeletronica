# Frente B — revisão documental — 05/12/2026

Não homologado. Sem alteração de motor, schema, runtime, fórmulas, eventos ou resultados históricos. Não importar candidato privado em produção.

O utilitário resolver-codigos-correcao.py recupera pesos exclusivamente de códigos inequívocos de gravidade que coincidem com coluna, legenda numérica única e demais linhas numéricas da própria aba. Recusa ambiguidades, códigos desconhecidos, ausência de legenda e divergências. Não modifica o arquivo original. Gera candidato e trilha privada em diretório novo. Execute `python scripts/test-resolver-codigos-correcao.py` e depois informe explicitamente os caminhos privados ao utilitário.

Evidência local: 8/8 testes sintéticos do resolvedor, 4/4 do saneamento anterior, 8 propostas documentais em 63 lacunas, restam 55 linhas sem peso explícito. 606 correspondências de critérios nas planilhas de Correção e Harmonia, não inclui os 252 itens de Interpretação. As 114 diferenças de Harmonia continuam sujeitas à homologação contextual. Os 70/70 gabaritos conferidos com o motor Inc18 verificam os resultados publicados, não substituem teste de todos os critérios nem integração oficial de concursos. Os catálogos, planilhas e matrizes com conteúdo de referência permanecem fora do Git.

O plano original identifica a fase 2 como revisor por quesito, coordenação geral em tempo real e modo rodeio configurável; fases posteriores e WhatsApp fora do escopo. Antes de avançar, concluir Frente B, integração A/B/C, sincronização e portões da ADR 001, conforme aplicáveis. A branch de regulamentos parte da base isolada original; integrar somente com revisão e CI do conjunto, sem sobrescrever a Frente A. Não fazer merge/deploy automático.
