# Causídico — MVP

Plataforma SaaS para advogados: **precificação de honorários** (com análise do caso por IA), **auditoria de contratos**, **recomendação de peças**, **pesquisa jurídica**, **prazos processuais**, **autos do processo** (inventário página a página, primeira etapa do Causídico 2.0), **CRM com link de triagem** e um **acervo de legislação** atualizável, com checkout por Pix, cartão ou boleto e uma área administrativa com papéis. A IA roda localmente (Ollama + Qwen) e **orienta, mas não redige**: não gera peças, minutas nem cláusulas.

| Camada | Escolha |
|---|---|
| App | Next.js 16 (App Router, Cache Components, `proxy.ts`), React 19, Tailwind CSS 4, shadcn/ui (Radix) |
| Banco | PostgreSQL 17 com Drizzle ORM. Local sem instalação (`embedded-postgres`); em produção, Neon — basta trocar `DATABASE_URL` |
| Login | Better Auth (e-mail e senha, verificação de e-mail, redefinição de senha, bloqueio de conta) |
| IA | Local, sem API externa: [Ollama](https://ollama.com) com o modelo aberto `qwen3.5:9b`, saídas estruturadas (JSON Schema gerado do Zod e validado de novo) |
| Pagamentos | Asaas: assinatura recorrente com Pix, cartão e boleto, e webhook |
| Acervo | Espelho Git de [ctresb/leis](https://github.com/ctresb/leis) (federal, 27 UFs, municípios, jurisprudência, reguladores e tratados), Diário Oficial da União e normas.leg.br |

## Rodar localmente

```bash
npm install
cp .env.example .env.local        # para testar o checkout, preencha ASAAS_API_KEY
npm run db:iniciar                # sobe o PostgreSQL local na porta 5433 (dados em %LOCALAPPDATA%/causidico)
npm run ia:iniciar                # baixa o Ollama e o qwen3.5:9b (~7,5 GB, só na 1ª vez) e sobe a IA local
npm run db:migrar                 # cria as tabelas
npm run db:semear                 # referências ilustrativas da OAB/SP para a calculadora
npm run acervo:sincronizar        # carga do acervo (retomável; a completa leva horas e ocupa ~10 GB)
npm run dev                       # http://localhost:3000
```

Depois de criar sua conta em `/cadastro`, torne-se desenvolvedor para ver a administração:

```bash
npm run usuario:papel -- seu@email.com desenvolvedor
```

Para testar sem cadastrar ninguém, `npm run usuario:teste` cria uma conta por papel (`dev@`, `admin@`, `suporte@`, `assinante@` com plano Profissional ativo e `novo@`, todas em `causidico.test`) e imprime senhas novas a cada execução. O script recusa rodar se `DATABASE_URL` não for local.

Sem `RESEND_API_KEY`, os e-mails (confirmação, senha, LGPD) não são enviados: ficam em **Administração → Sistema → Caixa de saída**. Para testar só parte do acervo: `npm run acervo:sincronizar -- --escopo federal,jurisprudencia` ou `-- --limite 1000`.

Verificações: `npm run typecheck`, `npm run lint`, `npm run build` e `npm run test:e2e`. Para servidor próprio (VPS), veja [DEPLOY.md](DEPLOY.md); para o dimensionamento da máquina, [CAPACIDADE.md](CAPACIDADE.md).

## Testes de ponta a ponta

`npm run test:e2e` (Playwright, `tests/e2e/`) usa o servidor local e as contas de `npm run usuario:teste`, cujas credenciais ficam em `tests/.auth/contas.json` (fora do git). Cobre:

- **Módulos novos (`tests/e2e/modulos.spec.ts`):** 13 casos de prazo, calculadora e linha do tempo de prazos com processo, cadastro de cliente, proposta que entra no CRM e vira cliente ao ser aceita, envio público pelo link de triagem e link inválido, e recomendação de peça com a IA.
- **Assinante (Profissional):** honorários com proposta e PDF, impostos e repasse por indicação no mínimo, análise do caso com IA (sem gravar o texto), auditoria de três contratos de exemplo (`tests/e2e/fixtures/contratos/`) por texto e por DOCX, ausência de minutas, limite de tamanho do contrato, pesquisa com peça recomendada, acervo (busca, artigo, procedência, cobertura), Minha conta com exportação LGPD e contato. Os itens criados ficam na conta.
- **Equipe:** desempenho, faturamento com CSV, resposta a contato, curadoria em dupla (inclusão aprovada, correção divergente rejeitada, conferência automática, integridade) e as fronteiras de cada papel.
- **Público:** página inicial, contato, documentos legais.
- **Fila de IA (`tests/e2e/fila.spec.ts`):** teto de 3 tarefas por pessoa, posição na fila na tela, painel "Suas análises de IA" e exclusão que tira a tarefa da fila.
- **Acervo (`tests/e2e/acervo-parser.spec.ts`):** rótulo e âncora dos artigos ("Art. 11. O Prêmio…", "Artigo 11 - O Plano…", "Art. 1o", "Art. 5º-A").
- **Autos (`tests/e2e/autos.spec.ts` e `autos-leitura.spec.ts`):** com o caso sintético da cobrança, envio de três volumes, leitura página a página, OCR das páginas escaneadas (as quatro com texto ficam legíveis, a foto fica sem conteúdo e o texto ilegível continua em revisão), cobertura contra o índice, busca de "R$ 60.000,00" e de uma data lida por OCR até a página com âncora, original baixado com o mesmo SHA-256, ausência dita em relação às páginas legíveis, revisão humana (correção de página ilegível e confirmação de página com datas divergentes entre duas leituras), reenvio idêntico sem nova leitura, volume retificado marcado como possível versão, busca híbrida do depoimento até a manifestação, a sentença e o comprovante por relações, corte da versão 1 sem o que veio depois, busca salva refeita no mesmo corte com a mesma impressão digital, reprocessamento seletivo (30% do manifesto), relações que não atravessam processos, outra conta sem acesso, origem externa recusada e exclusão dos originais. Também as regras de carimbo (e-SAJ e PJe), estado da página, hash do conteúdo, campos críticos, comparação de leituras, menções e fusão por posição. Não dependem da IA; o OCR roda de verdade e leva alguns minutos.
- **Roteiro do rito na tela (`tests/e2e/autos-roteiro.spec.ts`):** 3 casos sem IA e sem OCR — o roteiro abre com as 14 exigências e o caso ainda sem marcos, a decisão em cada item exige justificativa (ou vínculo) e fica registrada com autor, e o tempo ativo declarado é guardado e recusado quando vem vazio.
- **Roteiro do rito e medidas do caso (`tests/e2e/autos-rito.spec.ts`):** 21 casos das regras da Etapa 4 — as exigências da contestação cível (cada uma com dispositivo, o que conferir e a consequência de ficar de fora), a ordem do trabalho (o que tranca prazo antes do mérito), as preliminares do art. 337 com a ressalva do § 5º, a sugestão de material por palavras (sem acento e sem caixa, e que não sugere nada quando não há pistas), a contagem do roteiro e as contas de tempo (mediana, p90, latência de revisão com o que ficou sem revisão, duração na tela).
- **Validação jurídica dos autos (`tests/e2e/autos-validacao.spec.ts`):** 52 casos das regras da Etapa 3, sem IA e sem banco — ônus pelo art. 373 do CPC, cabimento e prazo de cada via (apelação de interlocutória é incabível; embargos são de 5 dias, não 15; fora do procedimento comum fica "fora do alcance"), conferência da fonte e da transcrição, valor com dígito perdido, identificador e data sem fonte, data posterior ao corte, folha trocada, página de outro processo, página que aguarda OCR, classificação de cada erro por consequência, os oito critérios de bloqueio e abstenção com sua precedência, e a pergunta virando consultas da busca.

Os testes de IA rodam de verdade com a IA local no ar (`npm run ia:iniciar`); sem ela, verificam que a falha chega ao usuário como mensagem clara. Com a IA, a suíte leva bem mais tempo: cada auditoria leva alguns minutos numa placa de 8 GB.

## Papéis e administração

| Papel | Acesso |
|---|---|
| `usuario` | Painel e módulos (com assinatura ativa) |
| `suporte` | + `/admin`: visão geral, usuários (sem o conteúdo de contratos e pesquisas), mensagens de contato, tarefas de IA com reprocessamento |
| `administrador` | + desempenho (clientes, ativos, receita, uso, funil), faturamento (cobranças, CSV, conferência), assinaturas, acervo e curadoria, LGPD, trilha de auditoria |
| `desenvolvedor` | + sistema: saúde do banco, variáveis de ambiente, retenção, caixa de saída de e-mails |

Quem não tem o papel recebe 404 (a área não se revela). Ninguém atribui papel acima do próprio pela interface; o primeiro desenvolvedor é definido com `npm run usuario:papel`. Mudanças de papel e bloqueios ficam na trilha de auditoria.

## Acervo de legislação

- **Carga e atualização**: `npm run acervo:sincronizar` compara o ID de cada arquivo do espelho Git com o gravado no banco e só processa o que mudou; o que saiu do repositório é marcado como removido. A mesma rotina faz a carga inicial e as atualizações, e pode ser interrompida e retomada.
- **Fontes oficiais**: `npm run acervo:dou -- --dias 7` registra publicações recentes do Diário Oficial da União ainda sem texto no acervo; `npm run acervo:enriquecer` traz nomes populares e indexação temática do normas.leg.br.
- **Consulta**: `/painel/acervo` busca por nome, número ou assunto, com filtros por esfera, UF, tipo, área, ano e vigência. Cada norma tem ementa, sumário navegável, link para a fonte oficial e explicação em linguagem simples gerada sob demanda.
- **IA**: pesquisa e auditoria citam o acervo por artigo, com link para a página da norma no artigo exato.

### Curadoria (administradores e desenvolvedores)

Em **Administração → Curadoria do acervo** a equipe inclui normas (ex.: publicada hoje no DOU), corrige texto ou dados e confere normas com a fonte oficial (`src/lib/acervo/curadoria.ts`):

1. Toda alteração indica o link da fonte oficial (gov.br, leg.br, jus.br, mp.br, def.br) e é **conferida automaticamente**: a página é baixada, o texto riscado (revogado) é descartado e cada artigo é procurado nela, ignorando notas de alteração e pontuação; também lista artigos vigentes da fonte que faltam (`src/lib/acervo/conferencia.ts`).
2. Inclusões e correções só entram no acervo com a **aprovação de outra pessoa** (quem propõe não aprova). Se a conferência divergir, o revisor precisa justificar por escrito. A tela de revisão mostra os dados e os artigos alterados lado a lado.
3. A conferência de uma norma sem mudança de texto é registrada na hora quando todos os artigos batem; se não, vai para revisão.
4. O texto aprovado recebe uma **impressão digital SHA-256**; a rotina diária e o botão "Verificar agora" acusam qualquer mudança feita fora desse fluxo.
5. Cada revisão guarda a versão anterior (histórico). Normas curadas não são sobrescritas pela sincronização: se o repositório mudar, aparece um alerta.

O assinante vê na página de cada norma de onde veio o texto e se (e como) foi conferido. A conferência automática depende de a fonte oficial responder: o Planalto, por exemplo, recusa acesso automatizado de alguns servidores, e aí a conferência fica para a revisão manual.

## Autos do processo (Causídico 2.0 · Etapas 1 a 5)

O **compilador dos autos**, o **gêmeo com cortes no tempo**, a **validação jurídica** e o **roteiro do rito** do estudo técnico do Causídico 2.0. Plano, medições e o que falta em [ROADMAP-2.0.md](ROADMAP-2.0.md).

- **Envio** (`/painel/autos`): o advogado abre os autos de um processo e envia os PDFs (volumes, peças, anexos), até 300 MB cada, opcionalmente com o total de páginas do índice do tribunal. Cada envio é uma versão dos autos, com recibo por arquivo e SHA-256. O mesmo PDF de novo não é relido; um envio interrompido continua na mesma versão.
- **Leitura nativa** em segundo plano (`src/lib/autos/fila.ts`), página a página, com ponto de retomada a cada 25 páginas. Cada página recebe estado (legível, em revisão, aguarda OCR, sem conteúdo, falha), carimbo de folha do e-SAJ e do PJe, hash do texto e versão do leitor.
- **OCR seletivo** (`src/lib/autos/ocr.ts`): só as páginas digitalizadas ou com texto nativo duvidoso, renderizadas a 300 dpi e lidas pelo Tesseract em português, no próprio servidor (o modelo vem como dependência; nada é baixado nem enviado para fora). Valores, datas, números de processo e outros números com confiança baixa disparam uma **segunda leitura** por outro método; se as duas discordarem, a página fica em revisão com as duas versões lado a lado. Na digitalizada vale a leitura do OCR; na duvidosa, só se sair legível. Toda leitura fica no histórico da página (`autos_leituras`).
- **Revisão humana**: na página em revisão, quem conferiu no original confirma o texto ou grava a correção. A revisão é registrada com autor e data, a leitura anterior continua no histórico e o texto volta à busca.
- **Na tela**: cobertura com denominadores separados (recebidas contra o índice; leitura contra as recebidas), mapa por intervalos de páginas, busca com trecho e âncora, página com o texto lido, a leitura (nativa ou OCR, confiança), o histórico e o link para o original na página exata.
- **Originais** ficam em `%LOCALAPPDATA%/causidico/objetos` (ou `CAUSIDICO_OBJETOS`), por conta e processo, e saem com o processo, a conta ou "Excluir os autos". A rotina diária apaga originais sem registro. A Política de Privacidade prevê essa guarda desde a versão 2026-11-30.
- **Desligado em produção** até `AUTOS_HABILITADO=true`, porque os originais ficam em disco: só num servidor com disco persistente (veja [DEPLOY.md](DEPLOY.md), seção Autos do processo).
- **Trabalhador separado**: em produção, o site roda com `AUTOS_FILA=false` e a leitura e o OCR rodam em `npm run autos:trabalhar`, para a CPU do OCR não competir com o site.
- **Relações entre páginas** (`src/lib/autos/mencoes.ts`): valores, datas, lotes, faturas, números de processo e citações de folha ("conforme fls. 14") de cada página, com validade no tempo.
- **Busca híbrida** (`src/lib/autos/recuperacao.ts`): o texto acha as páginas; as relações levam, em até 2 saltos, às páginas ligadas a elas (a manifestação que cita o depoimento, a sentença que cita a manifestação, o comprovante com o mesmo valor e lote). Cada achado mostra o caminho.
- **Cortes**: "Ver os autos como estavam em" reconstrói tudo num instante anterior (arquivos, leituras, revisões e relações de então). Uma busca salva guarda o corte e a impressão digital do resultado, e pode ser refeita depois para conferir que dá o mesmo.
- **Questões jurídicas** (`src/lib/autos/analise.ts`): o advogado pergunta, diz que polo representa, o rito e o ato em exame. A IA responde só com as páginas destes autos, citando a folha e transcrevendo o trecho de cada afirmação; um **verificador determinístico** (`verificacao.ts`) confere fonte, transcrição, valores, identificadores, datas, folhas, ônus (CPC, art. 373) e cabimento (via e prazo) contra a lei. Depois vêm o **julgador simulado** (cenários com fundamento, efeito e condição de mudança) e um **auditor independente**, que confere as afirmações sem receber a conclusão e só pode agravar o resultado da conferência.
- **Erros materiais por consequência e critérios de parada** (`juridico.ts`, `criterios.ts`): cada defeito é classificado pelo que muda (resultado, fundamento, forma ou nada). Quatro critérios de bloqueio e quatro de abstenção, escritos antes da análise, cada um com responsável, alcance, evidência de correção e condição de retomada. Com erro que muda o resultado, ou sem base nos autos, a conclusão não é entregue: aparecem o motivo e o que falta.
- **Investigação dos autos** (`investigacao.ts`): folha citada e não localizada, mesmo valor no mesmo lote em documentos diferentes, valores divergentes, leitura em revisão, páginas sem leitura e volume repetido. Cada sinal é hipótese com condição de descarte, e a decisão (confirmado, em parte, refutado) fica registrada com autor e data.
- **Roteiro do rito** (`rito.ts`, `piloto.ts`): as 14 exigências da contestação cível no procedimento comum, com o dispositivo e o que se perde se ficar de fora (prazo e termo inicial, preliminares do art. 337, impugnação específica do art. 341, fatos extintivos, provas, reconvenção). O roteiro não redige a peça: sugere o material dos autos que pode cobrir cada item e guarda a sua decisão. Ao lado dele, o **andamento do caso**: marcos, tempo de fila, duração das análises, latência de revisão (mediana e p90) e o tempo ativo que você declara — é com ele que a comparação com a rotina convencional vai ser feita.

```bash
npm run autos:sintetico                         # caso sintético da cobrança em PDF (4 volumes) para enviar pela tela
npm run autos:sintetico -- --paginas 14000      # autos grandes, 25% escaneadas
npm run autos:medir                             # lê o caso sintético sem banco e mostra estados e tempos
npm run autos:medir -- --ocr                    # o mesmo, com o OCR seletivo
npm run autos:medir -- --pasta C:\caminho\pdfs --ocr --amostra 50   # PDFs reais de uma pasta, OCR numa amostra
npm run autos:trabalhar                         # processo trabalhador da leitura e do OCR (com AUTOS_FILA=false no site)
npm run autos:avaliar                           # gabarito jurídico das 8 questões, sem IA (confere a classificação dos erros)
npm run autos:avaliar -- --modelo               # o mesmo com o modelo de verdade (precisa de npm run ia:iniciar; GPU recomendada)
npm run autos:capacidade                        # p95, falhas, fila, reprocessamento e custo por dossiê, do que está no banco
npm run autos:capacidade -- --dias 7 --gpu-hora 4,50 --cpu-hora 0,60
```

## Rotina diária

`GET /api/cron/diario` com `Authorization: Bearer <CRON_SECRET>` aplica a política de retenção (registros de acesso após 6 meses, e-mails após 7 dias, métricas de IA após 2 anos, mensagens de contato 2 anos após a resposta, auditoria, pedidos LGPD respondidos e cobranças de contas excluídas após 5 anos), verifica o DOU (Seção 1 e edição extra), enriquece 200 normas, confere a integridade dos textos conferidos (SHA-256) e apaga originais dos autos sem registro no banco e envios interrompidos há mais de um dia. Na Vercel, o agendamento já está em `vercel.json` (todo dia às 6h de Brasília); basta definir `CRON_SECRET`. A sincronização Git do acervo precisa de disco e roda num worker (máquina própria ou job agendado) com `npm run acervo:sincronizar`.

## Segurança

- **Autorização no servidor**: toda Server Action e rota de API checa sessão ou papel na primeira linha, e toda consulta de dado de usuário filtra pelo dono. A administração responde 404 a quem não tem o papel, e ninguém age sobre papel igual ou acima do próprio.
- **Limite de tentativas** (`src/lib/limite-taxa.ts`, tabela `limites_taxa`): login (8 por e-mail e 20 por IP a cada 15 min), cadastro, pedido e troca de senha, formulário LGPD e checkout. Os contadores ficam no banco, valem entre instâncias e guardam só o hash da chave.
- **Rotas HTTP do Better Auth**: as de login, cadastro, senha e perfil ficam fechadas (`disabledPaths`), porque o fluxo passa pelas Server Actions, que aplicam os limites e registram o aceite dos termos. Só ficam abertas as que os e-mails usam.
- **Confirmação de e-mail** exigida por padrão; `AUTH_EXIGIR_VERIFICACAO_EMAIL=false` só em desenvolvimento.
- **Cabeçalhos** (`next.config.ts`): proteção contra enquadramento, `nosniff`, política de referência, permissões e HSTS em produção.
- **Links de acesso**: o link de redefinição de senha usa o endereço configurado, nunca o cabeçalho da requisição; em produção, e-mails não enviados não têm o corpo guardado nem registrado.
- **Webhook e rotina diária**: token comparado em tempo constante; o webhook é idempotente pelo `id` do evento.
- **IP do cliente** (`ipDaRequisicao`): `X-Real-IP` ou a última entrada do `X-Forwarded-For` (a que o proxy acrescenta). Num servidor próprio, o Nginx sobrescreve esses cabeçalhos e o Next.js escuta só em `127.0.0.1` ([DEPLOY.md](DEPLOY.md)).
- **Administração**: o layout e cada página conferem o papel antes de qualquer saída. Com a pré-renderização parcial, as páginas renderizam em paralelo com o layout; sem a conferência na página, o cabeçalho estático dela iria no payload. Quem não é da equipe recebe a página "não encontrada" (HTTP 200, porque a casca do layout raiz já saiu), sem nada da área, nem no título.
- **Arquivos enviados**: o DOCX é descompactado com teto de 80 MB antes do leitor (bloqueia a "bomba de ZIP"), e o PDF tem limite de 300 páginas.
- **Busca no acervo**: no máximo 20 mil artigos encontrados entram na ordenação, e cada consulta de busca tem 10 s de tempo máximo no banco (`statement_timeout`). Antes, uma palavra comum ("prazo") levava até 2,5 minutos e segurava uma conexão do banco.
- **Pentest**: 70 verificações automatizadas contra o build de produção em 02/11/2026 (cabeçalhos, acesso sem login, papéis, acesso a dados de outra conta, rotas do Better Auth, CSRF, força bruta, redirecionamento, XSS armazenado, injeção na busca, arquivos maliciosos, cota com pedidos simultâneos). Resultado e correções em [SEGURANCA.md](SEGURANCA.md); para repetir, `npm run seguranca:pentest`.

O `npm audit` aponta avisos moderados em ferramentas de build e desenvolvimento (CLI do shadcn e `drizzle-kit`), que não rodam no servidor em produção.

## Conformidade legal do próprio site

Páginas `/contato`, `/termos`, `/privacidade`, `/cancelamento-e-reembolso`, `/acessibilidade` e `/privacidade/solicitacao` (pedidos de titulares, respondidos em Administração → LGPD). O cadastro registra a versão aceita dos documentos, a data e o IP. Em Minha conta o usuário corrige dados, baixa tudo em JSON e exclui a conta; o cancelamento dentro de 7 dias estorna automaticamente. Detalhes e pendências em [AUDITORIA-JURIDICA.md](AUDITORIA-JURIDICA.md).

A empresa ainda não foi aberta: em `src/lib/legal.ts`, os dados que não existem ficam `null`, e o site mostra "em constituição" ou "a definir", sem inventar nada. Enquanto não houver encarregado de dados, os pedidos LGPD chegam pelo formulário e a administração é avisada por e-mail. **Antes de abrir o site ao público**, preencha esses campos; o painel Administração → Sistema lista o que falta.

## Subir para o Neon

1. Crie o projeto no Neon (PostgreSQL 17) e use a URL com pooling em `DATABASE_URL`.
2. `npm run db:migrar` e `npm run db:semear` (ou importe a tabela real da OAB).
3. Acervo: o completo (1,2 milhão de normas) ocupa cerca de 10 GB. No plano gratuito (0,5 GB), carregue só uma parte, por exemplo `npm run acervo:sincronizar -- --escopo federal,jurisprudencia`. Num plano pago, copie o banco local com `pg_dump`/`pg_restore` ou rode a sincronização completa apontando para o Neon.

## Estrutura

```
.
├─ drizzle/                         migrações (0000: busca textual; 0001: esquema; 0002: limites de tentativas; 0003: curadoria, pagamentos, contato; 0004: CRM, prazos, peças; 0005: fila de IA; 0006: índice do apelido; 0007: autos do processo; 0008: OCR seletivo e histórico das leituras; 0009: cortes, menções e buscas salvas; 0010: índice das menções pendentes; 0011: questões, análises e achados da validação jurídica; 0012: roteiro do rito e medida do piloto)
├─ tests/e2e/                       testes de ponta a ponta (Playwright) e contratos de exemplo
├─ vercel.json                      agendamento da rotina diária
├─ scripts/
│  ├─ db.mts                        PostgreSQL local: iniciar, parar, status
│  ├─ ia.mts                        IA local (Ollama): iniciar, parar, status, baixar
│  ├─ acervo.mts                    sincronizar, dou, enriquecer, status, rotulos
│  ├─ autos/                        caso sintético dos autos (gerador.ts, sintetico.mts), medição da leitura e do OCR (medir.mts) e trabalhador (trabalhador.mts)
│  ├─ carga/                        teste de carga: perfis de GPU, emulador, simulação da fila e roteiro com N advogados
│  ├─ usuarios.mts                  papel <email> <papel>, equipe
│  ├─ contas-teste.mts              uma conta de teste por papel (só banco local)
│  └─ semear.mts                    referências ilustrativas da OAB
└─ src/
   ├─ proxy.ts                      redireciona quem não está logado
   ├─ db/                           conexão, esquema do Better Auth e da aplicação
   ├─ app/
   │  ├─ page.tsx, planos/          landing e planos
   │  ├─ (auth)/                    entrar, cadastro, recuperar e redefinir senha
   │  ├─ assinatura/                checkout Asaas e liberação do acesso
   │  ├─ painel/                    módulos, acervo e Minha conta
   │  ├─ admin/                     visão geral, desempenho, faturamento, usuários, contato, IA, assinaturas, acervo, curadoria, LGPD, auditoria, sistema
   │  ├─ termos/, privacidade/, cancelamento-e-reembolso/, acessibilidade/
   │  └─ api/                       auth, webhook do Asaas, cron diário, PDF, DOCX, exportação de dados
   ├─ lib/
   │  ├─ acervo/                    espelho Git, parser, gravação, busca, fontes oficiais
│  ├─ autos/                     armazenamento dos originais, leitor de PDF, OCR seletivo, classificação das páginas, fila de leitura e OCR, menções e histórico, busca híbrida, validação jurídica (regras do CPC, verificador determinístico, critérios de bloqueio e abstenção, investigação), roteiro do rito, medidas do caso e relatório de capacidade, consultas do dossiê
   │  ├─ ai/                        cliente Ollama, equipe de auditoria, pesquisa, análise do caso, explicações
   │  ├─ billing/                   Asaas, webhook, arrependimento
   │  ├─ pricing/                   motor de honorários e proposta
   │  ├─ auth.ts, better-auth.ts    sessão, papéis e assinatura
   │  ├─ legal.ts                   dados da empresa e versões dos documentos
   │  └─ registros.ts               registros de acesso, auditoria, uso de IA e retenção
   └─ components/                   marca, formulários, peças jurídicas, administração, shadcn/ui
```

## Decisões que valem saber

- **PostgreSQL + Better Auth em vez de Supabase**: o mesmo banco roda local e no Neon, sem serviços acoplados. A autorização é feita no servidor: toda consulta de dado de usuário filtra pelo dono.
- **Asaas em vez de Stripe**: o Stripe não cobra assinatura recorrente por Pix no Brasil. A troca de gateway fica isolada em `src/lib/billing/`.
- **Arquivos de contrato**: o PDF ou DOCX é lido em memória para extrair o texto e não é guardado. Os **autos** são diferentes: o original fica guardado, porque cada afirmação precisa reabrir a página exata (ver a seção Autos do processo).
- **Autos fora do proxy**: com o `proxy.ts`, o Next guarda o corpo de cada requisição na memória e o corta em 10 MB sem erro (`proxyClientMaxBodySize`). As rotas de `/api/autos` ficam fora do matcher e conferem sessão, assinatura e origem (contra CSRF) por conta própria (`src/lib/autos/acesso.ts`).
- **IA local em vez de API**: o conteúdo não sai do servidor e não há custo por token; o consumo é tempo de GPU. O modelo e o Ollama ficam em `%LOCALAPPDATA%/causidico/ollama`, fora do OneDrive. Uma auditoria faz 4 chamadas, a pesquisa e a peça 2, a análise do caso 1. O uso (tokens e tempo) aparece em Administração → Tarefas e uso de IA.
- **Fila de IA no banco** (`src/lib/ai/fila.ts`, tabela `tarefas_ia`): auditoria, pesquisa, peça e triagem entram numa fila que sobrevive a reinícios (a tarefa de um processo que parou volta para a fila pelo sinal de vida). `IA_PARALELO` define as vagas paralelas, igual ao paralelismo do servidor de IA. Entre as tarefas na fila, passa antes quem tem menos tarefas rodando, e cada pessoa tem no máximo 3 ao mesmo tempo (`IA_MAX_POR_USUARIO`). A triagem pública vai depois das demais. A análise do caso, em que o advogado espera na tela, passa à frente na próxima vaga e desiste depois de 180 s (`IA_ESPERA_MAXIMA_S`). A tela mostra a posição e a previsão, e a administração mostra a fila agora.
- **Cota do plano**: contada na mesma tabela, que não guarda conteúdo. Apagar o item não devolve a cota; erro e cancelamento antes de começar não contam. A cota e o teto por pessoa são conferidos na mesma transação que cria a tarefa, sob uma trava por usuário, então pedidos simultâneos não passam do limite.
- **Protocolo do servidor de IA**: `IA_API=ollama` (padrão) ou `IA_API=openai` para vLLM e SGLang, que agrupam dezenas de tarefas na mesma placa ([DEPLOY.md](DEPLOY.md)).
- **Medido numa RTX 2070 Super (8 GB)**: `qwen3.5:9b` com contexto de 32 mil tokens gera ~24 tokens/s com 81% do modelo na placa; o raciocínio ("thinking") multiplicou o tempo por 18 e fica desligado (`OLLAMA_PENSAR`). O contexto limita o contrato auditado a ~34 mil caracteres (~10 páginas).
- **A IA não redige**: a auditoria aponta o que corrigir (sem cláusula pronta), a pesquisa e o módulo Peças recomendam a peça (requisitos legais, fundamentos, pedidos cabíveis, provas, prazos) e as minutas foram retiradas. A carta-proposta de honorários continua.
- **Citações conferidas no acervo** (`src/lib/acervo/citacoes.ts`): o modelo local erra número de artigo. Depois de cada auditoria, pesquisa e recomendação de peça, cada fundamento citado ("Lei nº 8.245/1991, art. 4º", "CC, art. 422", "art. 51 do CDC") é procurado no acervo; o artigo encontrado vira fonte com o texto oficial e o inexistente vira alerta em vermelho. Não detecta artigo existente citado fora de contexto.
- **Prazos** (`src/lib/prazos/calculo.ts`, funções puras): CPC e CLT em dias úteis, CPP em dias corridos com início em dia útil (Súmula 310 do STF) e prorrogação do vencimento, DJe (Lei 11.419/2006, art. 4º), suspensão de 20/12 a 20/01 (CPC 220, CLT 775-A, CPP 798-A, com a exceção de réu preso) e expediente reduzido (CPC 224, § 1º). Os dias sem expediente sugeridos são conservadores (na dúvida, prazo mais curto); feriados locais e suspensões do tribunal são cadastrados pelo advogado. 13 casos conferidos à mão estão em `tests/e2e/modulos.spec.ts`.
- **CRM e triagem**: o link `/triagem/<código>` é público, sem login, com aviso de privacidade (advogado controlador, Causídico operador), campo invisível contra robôs e limite por IP e por link. O caso vira lead no CRM, e a IA sugere complexidade e risco em segundo plano. Proposta salva na calculadora entra no CRM pelo nome do cliente; proposta aceita torna o lead cliente.
- **Produção com vários advogados**: a Vercel não roda o Ollama. A IA precisa de um servidor com GPU acessível pelo app via `OLLAMA_URL`, em rede privada. O teste de carga com 100 advogados simultâneos e a máquina recomendada estão em [CAPACIDADE.md](CAPACIDADE.md); as ferramentas (`npm run carga:simular`, `carga:emulador`, `carga:teste`) ficam em `scripts/carga/` para repetir o teste na máquina contratada.
- **Acervo, contagens**: as contagens por esfera, área e UF percorrem 1,2 milhão de normas e ficam prontas em `acervo_estado` (`src/lib/acervo/estatisticas.ts`), recalculadas pela rotina diária e ao fim da sincronização. A tela do acervo abria em até 30 s com o disco frio; agora abre em menos de 1 s.

## Pendências conhecidas

- **Dados da empresa**: campos `null` em `src/lib/legal.ts` até a abertura da empresa.
- **Tabela da OAB**: `db:semear` traz só valores ilustrativos de SP, e a interface avisa disso. Importe as tabelas vigentes de cada seccional em `oab_fee_references`.
- **PDF digitalizado**: um PDF que é só imagem é recusado com orientação ao usuário.
- **Ainda não implementado**: troca de plano sem cancelar e vários usuários por escritório.
- **Faturamento**: o livro de cobranças (`pagamentos`) é preenchido pelo webhook a partir desta versão; cobranças anteriores não aparecem.
