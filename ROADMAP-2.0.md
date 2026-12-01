# Causídico 2.0 — implantação do estudo técnico

Acompanha a implantação do *Causídico 2.0 — Estudo técnico e arquitetura de referência* (28/11/2026) neste código. A ordem segue a "Sequência de validação técnica e jurídica" do estudo (p. 83): cada etapa só avança com a evidência pedida.

| Etapa | Escopo | Evidência para avançar | Situação |
|---|---|---|---|
| 1 · Protótipo de compilação | Casos sintéticos, manifesto, ingestão, leitura nativa, OCR seletivo, âncoras | Cobertura reconciliada e abertura da página original para achados de controle | **Concluída no caso sintético** (pendências abaixo) |
| 2 · Gêmeo e recuperação | Versões, cortes históricos, grafo, busca lexical e híbrida, acesso por processo, reprocessamento | Reproduzir resposta em corte anterior e recuperar evidência distante sem ultrapassar permissões | **Concluída no caso sintético**, sem a lista semântica (pendências abaixo) |
| 3 · Validação jurídica | Fonte, data, cabimento, ônus; investigação, julgador simulado, auditor | Erros materiais classificados por consequência; critérios de bloqueio e abstenção | **Concluída no caso sintético** na parte conferível; as três passagens do modelo pedem GPU (pendências abaixo) |
| 4 · Operação assistida | Fluxo completo num rito (piloto: contestação cível contratual, TJSP) | Tempo ativo e qualidade contra a rotina convencional | **Em andamento**: o roteiro do rito e o instrumento de medida existem; a comparação depende de GPU e de advogados avaliando |
| 5 · Escala progressiva | Autos longos e multimodais, paralelismo, cargas separadas | p95, falhas, custo de reprocessamento e por dossiê revisado | **Em andamento**: o instrumento que extrai esses números existe; medir pede a GPU contratada e autos longos |

## Etapa 1 · o que já existe

Módulo **Autos do processo** (`/painel/autos`), parte do M01 · Compilador:

- **Ingestão** (`src/app/api/autos/importacoes/[id]/arquivos/route.ts`): o PDF vai em streaming para o disco enquanto o SHA-256 é calculado, até 300 MB por arquivo. Cada envio é uma **versão dos autos** (`autos_importacoes`) com **recibo** por arquivo (`autos_recebimentos`). O mesmo conteúdo no mesmo processo vira "duplicata exata", sem nova leitura; o mesmo arquivo reenviado na mesma versão devolve o mesmo recibo. Um envio interrompido continua na mesma versão.
- **Originais preservados** (`src/lib/autos/armazenamento.ts`): endereçados pelo hash, por conta e processo, conferidos contra o hash antes de cada leitura. Saem com o processo, a conta ou o botão "Excluir os autos"; a rotina diária apaga o que sobrar sem registro.
- **Leitura página a página** (`src/lib/autos/leitor.ts`, `classificacao.ts`): rota nativa com pdf.js. Cada página recebe estado (legível, em revisão, aguarda OCR, sem conteúdo, falha), qualidade do texto, presença de imagem, dimensões, carimbo de folha do e-SAJ ("fls. 401") e do PJe ("Num. … - Pág. …"), hash do texto e versão do leitor.
- **OCR seletivo** (`src/lib/autos/ocr.ts`): só as páginas digitalizadas ou com texto nativo duvidoso. Renderização a 300 dpi (pdf.js no `@napi-rs/canvas`) e Tesseract em português (`tesseract.js`, em worker threads, modelo `best_int` como dependência: nada é baixado nem enviado para fora). Palavras com dígito abaixo de 85% de confiança disparam uma **segunda leitura** (400 dpi, outra segmentação); os campos críticos das duas (valores, datas, número CNJ, números longos) são comparados e, se divergirem, a página fica em revisão com as duas versões à vista (o exemplo da p. 23: "13/08" × "18/08"). Na digitalizada vale o OCR; na duvidosa, só se sair legível. O texto nativo substituído fica guardado.
- **Histórico das leituras** (`autos_leituras`): cada OCR e cada revisão humana é um evento com versão, confiança, autor, campos críticos e resultado.
- **Revisão humana**: na página em revisão, a pessoa confirma o texto ou grava a correção; fica registrada com autor e data, e o texto volta à busca com nova impressão digital.
- **Fila com retomada** (`src/lib/autos/fila.ts`), em duas etapas por arquivo (leitura nativa, depois OCR): lotes gravados em transação com o ponto de retomada; a tentativa é a concessão do trabalhador (quem a perde não grava mais); arquivo apagado no meio da leitura para de publicar. Um pool de workers do Tesseract por processo (`AUTOS_OCR_PARALELO`).
- **Processo trabalhador** (`npm run autos:trabalhar`): leitura e OCR fora do servidor web (`AUTOS_FILA=false` no site); vários trabalhadores podem dividir a fila.
- **Possível duplicata de versão**: arquivo com metade ou mais das páginas legíveis iguais às de outro é marcado, sem descartar nenhum dos dois.
- **Cobertura com denominadores separados**: esperadas (índice informado) × recebidas; leitura sobre as recebidas.
- **Busca com âncora e enunciado de ausência**: busca textual sem acento e sequência exata para valores e números; o "não localizado" vale para as páginas legíveis do corte e diz o que ficou de fora.
- **Página com âncora completa** e link para o original na página exata (`#page=N`).
- **Caso sintético** (`scripts/autos/gerador.ts`, `npm run autos:sintetico`), com páginas escaneadas que têm texto de verdade na imagem, foto sem texto e texto nativo ilegível, e **medição sem banco** (`npm run autos:medir`, com `--ocr`).
- **Testes**: `tests/e2e/autos-leitura.spec.ts` (regras, incluindo campos críticos e comparação de leituras) e `tests/e2e/autos.spec.ts` (fluxo completo com OCR real, busca no texto do OCR, revisão humana, divergência confirmada, isolamento entre contas, origem externa recusada e exclusão dos originais).

### Medições (30/11/2026, esta máquina de desenvolvimento, um processo)

| Corpus | Resultado |
|---|---|
| Caso da cobrança, 4 volumes, 53 páginas, leitura nativa | 41 legíveis, 2 em revisão, 8 aguardam OCR, 2 sem conteúdo: igual ao gabarito do gerador. Carimbo de folha em 53 de 53 |
| O mesmo, com OCR (10 páginas) | As 8 escaneadas: 7 com texto ficam legíveis e a foto fica sem conteúdo; as 2 de texto ilegível continuam em revisão. Total: 48 legíveis, 2 em revisão, 3 sem conteúdo. Mediana de 7,9 s e p95 de 18,9 s por página; 4 de 10 pediram segunda leitura; nenhuma divergência |
| Autos grandes, 14 volumes, 14.000 páginas, 25% escaneadas (cenário da p. 26), leitura nativa | 10.500 legíveis e 3.500 aguardando OCR, igual ao estudo. 58,7 s (238 páginas/s); mediana 3,2 ms e p95 8,8 ms por página; pico de 359 MB |
| O mesmo, OCR numa amostra de 60 páginas escaneadas | Todas legíveis. Mediana de 9,3 s e p95 de 30,7 s por página; 24 de 60 pediram segunda leitura; nenhuma divergência; pico de 739 MB no processo. Medido com outros testes disputando a CPU: os tempos estão pessimistas |

**O OCR é o gargalo.** Pela mediana medida, as 3.500 páginas escaneadas levariam na ordem de 9 horas com um worker; com 4 vagas (`AUTOS_OCR_PARALELO=4`) numa máquina com núcleos livres, na ordem de 2 a 3 horas. É estimativa: as páginas sintéticas são simples e a máquina estava ocupada. Antes de dimensionar, meça com autos reais (`npm run autos:medir -- --pasta <pdfs> --ocr --amostra 50`). A primeira leitura (nativa) dá o índice dos autos em minutos; o OCR completa as escaneadas em segundo plano, e a tela mostra o que ainda falta.

### Pendências da Etapa 1 (não bloqueiam a Etapa 2)

1. **Calibrar o OCR com autos reais autorizados**: os limiares (70% de confiança da página, 85% para palavras com dígito) foram escolhidos no caso sintético, onde 40% das páginas pediram segunda leitura. Medir quantas divergências reais aparecem e quanto custam antes de mudar os números.
2. **Índice declarado por item**: hoje o advogado informa o total de páginas do índice; falta reconciliar evento por evento (peça listada sem arquivo, arquivo sem evento).
3. **Armazenamento de objetos** para hospedagem sem disco persistente (Vercel): trocar `armazenamento.ts` por um S3 compatível privado, com as mesmas chaves.
4. **Envio em partes** para volumes acima do limite por arquivo, com retomada no meio do arquivo.
5. **Regiões da página**: o OCR guarda a confiança da página e das palavras com dígito; a âncora por região (caixa delimitadora de cada trecho citado, p. 23) entra quando a Etapa 2 passar a citar trechos, não páginas inteiras.

## Etapa 2 · o que já existe

Gêmeo e recuperação (p. 83). A evidência pedida, reproduzir uma resposta num corte anterior e recuperar uma prova distante sem passar das permissões, está coberta por teste de ponta a ponta.

- **Tempo de registro** (p. 28). Cada página tem o instante em que passou a ser conhecida (`registrada_em`) e o histórico das leituras adotadas (`autos_leituras`): antes da primeira leitura nova de uma página, a nativa entra no histórico com o instante original. A função `autos_paginas_no_corte(processo, conta, instante)` (migração 0009) devolve as páginas como eram conhecidas no instante, cada uma com a leitura que valia então.
- **Relações entre páginas** (M04 no próprio PostgreSQL, p. 29). As menções de cada página (`autos_mencoes`, `src/lib/autos/mencoes.ts`): valores, datas completas, identificadores rotulados (lote, fatura, rubrica, conta) e códigos, números CNJ, documentos do tribunal e citações de folha. Têm validade (`valida_de`, `valida_ate`): quando o texto vigente muda (OCR, revisão), as menções antigas são encerradas, não apagadas. Ficam de fora datas sem ano, números soltos e nomes de pessoas (homônimos).
- **Busca híbrida** (`src/lib/autos/recuperacao.ts`, pp. 24 e 33). Lista textual (busca sem acento e com radical, mais a sequência exata para números) e lista estrutural: a partir dos 8 melhores achados do texto, até 2 saltos por mesmo valor, mesmo identificador, mesmo número, mesma data e citação de folha nos dois sentidos, com no máximo 12 páginas por fronteira e 40 no total. Chaves que aparecem em mais de 8 páginas não ligam nada e são informadas. As duas listas são fundidas por posição (RRF, k=60). Cada achado traz o caminho, página a página (do depoimento, citado pela manifestação, que é citada pela sentença) e a tela avisa que relações são ligações candidatas, não prova.
- **Cortes na tela**: o seletor "Ver os autos como estavam em" (fim da leitura de cada versão ou outro instante) reconstrói cobertura, mapa, versões, busca e página. Nada pode ser alterado nesse modo, e a página diz se a leitura mudou depois.
- **Buscas reproduzíveis** (`autos_consultas`): a busca salva guarda o corte, as versões das ferramentas (leitor, OCR, menções, busca) e a impressão digital do resultado (original, página, origem e hash do texto no corte, em ordem). "Refazer no mesmo corte" confere a impressão; "Comparar com hoje" lista o que passou a aparecer, o que saiu e o que teve o texto mudado.
- **Reprocessamento seletivo** (p. 26): cada versão mostra quanto do manifesto precisou de leitura nova ("leu 16 páginas novas de 53, 30%"). As menções são reextraídas só nas páginas nunca extraídas ou de uma versão anterior do extrator, por uma varredura com índice parcial.
- **Recorte por processo e conta** em todas as consultas: a expansão por relações nunca atravessa processos nem contas, inclusive com o mesmo valor e o mesmo lote em outro processo (testado).

### Medições da Etapa 2 (01/12/2026, esta máquina, banco local)

| Corpus | Resultado |
|---|---|
| 14.000 páginas sintéticas com citações de folha e lotes (OCR desligado), leitura nativa com menções | 74 s; 20.998 menções |
| Busca textual, agora / no corte (metade dos volumes) | Mediana de 32 ms / 74 ms |
| Palavra frequente com expansão por relações (30 achados, 19 por relação), agora / no corte | Mediana de 153 ms / 174 ms |

### Pendências da Etapa 2 (não bloqueiam a Etapa 3)

1. **Lista semântica** (vetores): o PostgreSQL local não tem pgvector e não há modelo de embeddings no servidor. A busca já funde listas por posição; a vetorial entra como terceira lista quando houver pgvector (Neon tem; numa VPS, instalar o pacote) e um modelo de embeddings multilíngue no servidor de IA (vLLM ou Ollama). É decisão de infraestrutura e de modelo; o estudo pede para medir o ganho sob filtro antes (pp. 35 e 87).
2. **Tempo de validade** (p. 28): o corte atual é de tempo de registro (o que se sabia em cada instante). O tempo de validade (a data a que um fato se refere) depende das proposições do M02, que ainda não existem; as datas extraídas das páginas são o ponto de partida.
3. **Concorrência no instante do corte**: uma gravação que começou antes do corte e terminou depois dele pode aparecer ao refazer a busca. A impressão digital acusa a diferença; não houve caso nos testes.

## Etapa 3 · o que já existe

Validação jurídica (p. 83). A evidência pedida, erros materiais classificados por consequência e critérios explícitos de bloqueio e abstenção, está no código e sob teste. A ordem é a do estudo (p. 46): **o verificador determinístico é autoritativo** e o modelo não decide o destino da própria resposta.

- **Questão jurídica** (`autos_questoes`): pergunta, polo que o advogado representa, rito e ato em exame. Não é burocracia: o polo decide de quem é o ônus, o rito decide se a tabela de vias se aplica e o ato decide o cabimento.
- **Recuperação da questão** (`src/lib/autos/consulta.ts` e `analise.ts`): a pergunta não é uma boa consulta textual, então vira três tipos de consulta: a larga (palavras de conteúdo ligadas por "ou"), as sequências exatas citadas (valores, datas, códigos, número CNJ) e as estreitas, pelas palavras que aparecem em menos páginas *destes* autos. A melhor página de cada consulta entra no escopo antes da fusão por posição: a página que só uma palavra rara alcança perderia a fusão, e é justamente ela que a questão costuma precisar.
- **Afirmações com fonte**: o modelo responde em afirmações, cada uma com o id da página e a transcrição literal do trecho, mais a natureza do fato e de quem é o ônus. Nenhuma afirmação entra na tela sem o estado da conferência e a página de origem.
- **Verificador determinístico** (`src/lib/autos/verificacao.ts`, p. 46 do estudo: "um verificador determinístico confere números, IDs e datas onde é possível"): confere se a página citada existe no corte, se é deste processo e desta conta, se está lida, se a transcrição está no texto da página (sem acento, sem caixa, espaços colapsados), se cada valor, identificador, número de processo, documento e data da afirmação aparece na página, se a folha citada é a da página ou é citada no texto dela, se a data não é posterior ao corte e se o ônus atribuído é o que o CPC distribui.
- **Ônus e cabimento conferidos contra a lei** (`src/lib/autos/juridico.ts`): ônus pelo art. 373 do CPC (constitutivo do autor; impeditivo, modificativo e extintivo do réu; questão processual fora do artigo) e tabela de vias com dispositivo, prazo em dias úteis e condição a conferir (apelação, agravo de instrumento, embargos de declaração, agravo interno, recurso especial, extraordinário, contestação, impugnação ao cumprimento). O alcance é declarado: fora do procedimento comum cível, a via fica "fora do alcance" em vez de ser adivinhada.
- **Erros materiais classificados por consequência** (a evidência da etapa): a mesma tabela decide tudo, e é ela que o teste confere. Fonte inexistente, transcrição não encontrada, valor divergente, data posterior ao corte, ônus no polo errado, via incabível e prazo divergente **mudam o resultado** em afirmação essencial; identificador divergente e data sem fonte **mudam o fundamento**; folha trocada **muda a forma**; em afirmação acessória, cada um pesa um grau menos.
- **Critérios de bloqueio e de abstenção** (`src/lib/autos/criterios.ts`), escritos antes de qualquer análise, cada um com responsável, alcance, evidência de correção e condição de retomada, como a p. 19 exige. Bloqueio: erro que muda o resultado (B1), fonte fora do escopo autorizado (B2), via ou prazo divergente da lei (B3), cobertura insuficiente nos autos (B4). Abstenção: sem base documental para o elemento essencial (A1), documento esperado ausente (A2), duas leituras defensáveis sobre a mesma prova (A3), questão que depende de fato posterior ao corte (A4). Bloqueio vence abstenção, abstenção vence a resposta, e todos os critérios acionados ficam registrados, não só o primeiro.
- **Julgador simulado**: recebe as afirmações que passaram na conferência e produz os cenários (acolhimento, parcial, rejeição, questão processual, insuficiência de prova), cada um com fundamento determinante, efeito, ponto contestável e condição de mudança. A tela diz que é simulação de posições processuais, que não prevê resultado e que não corresponde à intenção de nenhum juiz.
- **Auditor independente**: segunda passagem do modelo que **não recebe a conclusão nem os cenários** (p. 44: "um auditor pode confrontar âncoras antes de conhecer o consenso"). Marca cada afirmação como verificada, divergente, sem fonte, dependente de revisão ou imaterial, e só pode **agravar** o estado que a conferência determinística deu.
- **Investigação proativa (M05)** (`src/lib/autos/investigacao.ts`, pp. 31 e 32): seis detectores determinísticos sobre as páginas e as menções — folha citada e não localizada nos autos, mesmo valor e mesmo identificador em documentos diferentes (o exemplo de dupla dedução da p. 48), valores diferentes para o mesmo identificador, campo crítico lido de duas formas, páginas sem leitura e volume com outra versão. Cada achado traz indício, diligência de baixo custo e **condição de descarte**; páginas de conteúdo idêntico (volume rejuntado) não contam como documentos diferentes. A varredura roda quando uma versão dos autos termina de ser lida, não cria o mesmo achado duas vezes e não desfaz decisão humana; quem confirma, confirma em parte ou refuta é o advogado, com justificativa, autor e data.
- **Na tela**: no dossiê, as seções "Questões jurídicas" e "Investigação dos autos"; na questão, a decisão com o que ela significa, os critérios acionados com responsável e retomada, as afirmações com selo e link para a página, os erros materiais agrupados por consequência, a via e o prazo, o que falta nos autos, os cenários, as divergências do auditor e a procedência (corte usado, impressão digital das páginas, versões das ferramentas, modelo e duração). Em bloqueio ou abstenção, a conclusão que o modelo havia escrito fica atrás de um clique, marcada como sem valor de conclusão.
- **Fila e reprodução**: a análise é uma tarefa da fila de IA (tipo `validacao`, com etapas na tela, retomada de tarefa abandonada e cota do plano — conta como análise). Cada análise guarda o corte, e os botões "Analisar de novo, com os autos de agora" e "Repetir no mesmo corte" permitem comparar: o histórico diz se a análise anterior usou as mesmas páginas (impressão digital).
- **Gabarito jurídico e avaliação** (`scripts/autos/gabarito.ts`, `npm run autos:avaliar`): oito questões sobre o caso sintético, cada uma com a resposta certa escrita por extenso, as folhas que a recuperação precisa trazer e, quando é o caso, um **erro plantado**. Dois modos: ensaio (sem IA, com as respostas do gabarito) mede a conferência com denominador conhecido; `--modelo` roda as três passagens de verdade e imprime a conclusão ao lado do gabarito, para conferência humana.

### Medições da Etapa 3 (01/12/2026, esta máquina, banco local)

| O que | Resultado |
|---|---|
| Oito questões do gabarito, modo ensaio (sem IA) | 8 de 8 conformes: decisão, critérios acionados e erros materiais iguais ao esperado. Mediana de 0,1 s por questão |
| Erros plantados, classificados por consequência | 5 que mudam o resultado (transcrição inventada, valor com dígito perdido, ônus no polo errado, via incabível, prazo divergente) e 1 que muda o fundamento (data sem fonte). Decisões: 5 bloqueadas, 1 abstenção, 2 respondidas |
| Investigação no caso sintético | 3 sinais: R$ 60.000,00 no lote R-17 em 3 documentos, lote R-17 com 2 valores diferentes, volume retificado que repete o volume 2 |
| Regras da etapa | 52 testes (`tests/e2e/autos-validacao.spec.ts`), sem IA e sem banco |
| Modelo local nesta máquina (não concluída) | A GPU não foi reconhecida nesta execução (`total_vram=0`) e o `qwen3.5:9b` rodou na CPU: **5,3 a 6,4 tokens/s lendo o prompt** e **2,2 tokens/s gerando**. Numa questão com escopo reduzido a 6 páginas (prompt de 2 mil tokens), a passagem das afirmações levou 16m33s e a do julgador, 20m35s; a medição foi interrompida antes do fim, porque esta máquina não comporta o modelo. Fica para a máquina com GPU |

**Um limite do cliente de IA apareceu nessa medição e foi corrigido**: o `fetch` do Node desiste de esperar o começo da resposta em 5 minutos (`headersTimeout` do undici, que não é configurável por requisição), e abortava a chamada mesmo com o nosso teto de 20 minutos. O cliente passou a usar `node:http` com streaming, então o teto que vale é o nosso. Isso também protege o servidor com GPU sob fila cheia, onde o primeiro token pode demorar.

### Pendências da Etapa 3

1. **Rodar as oito questões com o modelo numa máquina com GPU** e medir o que só o modelo responde: quantas âncoras do gabarito a resposta cita, quantos erros materiais o modelo comete, quantos a conferência pega e quantas vezes o auditor independente agrava um item. O comando já existe (`npm run autos:avaliar -- --modelo`); numa máquina sem GPU, `AUTOS_PAGINAS_NO_PROMPT` reduz o escopo do prompt, e o efeito disso no recall precisa ser medido. Na mesma máquina, convém repassar a suíte de navegador: nesta, com o modelo ocupando todos os núcleos, dois casos de `modulos.spec.ts` falharam por disputa de recursos (a criação de processo não navegou em 30 s e o pedido de peça ficou 15 min na fila do Ollama, mais que o teto de 14 do teste) — nada a ver com o código da etapa, mas é preciso ver os dois verdes sem concorrência.
2. **Revisão por advogado(a)** da tabela de vias e prazos, da distribuição do ônus e, principalmente, da classificação dos erros por consequência: é ela que decide o que bloqueia uma resposta.
3. **Alcance das vias**: só procedimento comum cível, inclusive cumprimento de sentença. Juizado (Lei 9.099), trabalhista e penal ficam "fora do alcance" por decisão explícita, e precisam de tabela própria antes de o módulo ser usado nesses ritos.
4. **Arena completa (M06)**: existem o julgador simulado e o auditor independente, não as oito etapas de oposição (teses seladas às cegas, ataque à própria estratégia, reconstrução ponto a ponto, nova rodada com delta). O estudo pede medir o ganho da Arena contra a análise estruturada sem ela (braços E e F da p. 74).
5. **Detectores que dependem do M02**: cronologia improvável (documento datado depois do ato que o cita) e anexo esperado por tipo documental precisam de proposições e datas tipadas por documento, que o M02 ainda não produz.
6. **Ônus por elemento da questão**: hoje o ônus é conferido afirmação por afirmação. Dizer "falta prova do elemento X, que é seu" exige os elementos da questão jurídica tipados (M02 e M03).
7. **Casos sintéticos de outras matérias**: o gabarito cobre um caso de cobrança. O estudo pede de 60 a 100 casos cegos em faixas de tamanho (p. 76).

## Etapa 4 · o que já existe

Operação assistida (p. 83), no rito do piloto do estudo: **contestação cível contratual** (pp. 9 e 104). A etapa é de medição, e a evidência que ela pede — comparar tempo ativo e qualidade com a rotina convencional — depende de máquina com GPU e de advogados avaliando. O que está pronto é o fluxo e o instrumento de medida.

- **Roteiro do rito** (`src/lib/autos/rito.ts`): as 14 exigências da contestação cível no procedimento comum, cada uma com o dispositivo, o que conferir e **o que se perde se ficar de fora**. Na ordem do trabalho: prazo e termo inicial (CPC, arts. 335, 219 e 231), prazo em dobro (229, 180, 183, 186), desinteresse na audiência (334, § 5º), representação e procuração (103 e 104), toda a defesa numa só peça (336 e 342), preliminares do art. 337 com a ressalva do § 5º, valor da causa (293), gratuidade (100), impugnação específica de cada fato (341), fatos impeditivos, modificativos e extintivos (350 e 373, II), defesa sobre o contrato, documentos (434 e 435), provas a produzir e o que falta nos autos, e reconvenção (343).
- **O roteiro não redige e não decide**: ele aponta o material dos autos que *pode* cobrir cada item — as questões já conferidas na Etapa 3 e os achados da investigação — e guarda a decisão do advogado (coberto, não se aplica, de volta à lista) com justificativa, autor e data. A sugestão é casamento de palavras e a tela diz isso: "sugestão por palavras, não prova". Material apagado depois sai dos vínculos na leitura, para o roteiro não afirmar ter ligado o que já não existe.
- **Andamento do caso** (`src/lib/autos/piloto.ts`): os marcos saem das tabelas que já existem, sem gravar nada duas vezes — autos chegaram, leitura concluída, primeira revisão humana, primeira questão, primeira análise pronta, última decisão humana. Com eles, os tempos: dos autos até a leitura, espera na fila de IA, duração da análise e **latência de revisão** (de cada resultado pronto até a primeira decisão humana depois dele, mediana e p90), mais o número de resultados prontos que ninguém revisou ainda — que é pendência, não zero.
- **Tempo ativo declarado** (`autos_piloto`): o único número que o sistema não consegue derivar. É com ele que a comparação com a rotina convencional vai ser feita, então a tela pede os minutos de trabalho ativo no caso e a avaliação de quem fez.

### Medições da Etapa 4 (01/12/2026)

| O que | Resultado |
|---|---|
| Regras do rito e as contas de tempo | 21 testes (`tests/e2e/autos-rito.spec.ts`), sem IA e sem banco |
| Roteiro e painel do caso na tela | 3 casos de ponta a ponta (`tests/e2e/autos-roteiro.spec.ts`), sem IA e sem OCR: as 14 exigências, a decisão com justificativa registrada e o tempo ativo declarado |
| Comparação com a rotina convencional | **Não medida.** Depende da máquina com GPU (a validação jurídica precisa responder em minutos) e de advogados avaliando casos às cegas |

### Pendências da Etapa 4

1. **A medição em si**: rodar o fluxo completo num caso de contestação, com a IA respondendo em minutos, e comparar tempo ativo e qualidade com um caso conduzido na rotina convencional (braços A e F da p. 74 do estudo). Sem isso a etapa não fecha.
2. **Simultaneidade, restauração e degradação**: os mecanismos existem (concessão por tentativa na leitura, retomada de tarefa abandonada na fila de IA, teto por pessoa, análise que falha com a IA fora do ar e pode ser refeita), mas faltam os cenários de teste que o estudo pede, e eles precisam de uma máquina que aguente IA e navegador ao mesmo tempo.
3. **Revisão por advogado(a) do roteiro**: as 14 exigências e as consequências escritas nelas são conteúdo jurídico e precisam de conferência antes do piloto.
4. **Outros ritos**: só a contestação cível do procedimento comum está escrita. Juizado, trabalhista e penal precisam de roteiro próprio, como a tabela de vias da Etapa 3.
5. **Fatos da inicial item a item**: a impugnação específica (art. 341) é a exigência que mais depende de leitura humana hoje, porque listar os fatos alegados na inicial exige as proposições do M02.

## Etapa 5 · o que já existe

Escala progressiva (p. 83). A evidência que a etapa pede é um conjunto de números — p95, taxa de falhas, custo de reprocessamento, duração da fila e custo por dossiê revisado — e sem o instrumento que os extrai a medição não acontece nem com a GPU contratada. O instrumento é o que está pronto.

- **Relatório de capacidade** (`src/lib/autos/capacidade.ts`, `npm run autos:capacidade`): tira do banco, numa janela de dias e opcionalmente de uma conta só, a leitura (arquivos, páginas, páginas por segundo, segundos por página p50 e p95, falhas e arquivos protegidos), o OCR (páginas, segundos por página p50 e p95, falhas, indisponibilidade, páginas em revisão sem conferência), a fila de IA (espera e duração p50 e p95, taxa de erro, tarefas retomadas depois de abandono), a validação jurídica (análises por decisão e duração p50 e p95), o reprocessamento (versões, páginas relidas contra o manifesto e a fração relida p50), o uso do modelo (chamadas, tokens, tempo) e os dossiês (com autos, com análise, revisados).
- **Custo modelado** (`src/lib/autos/medidas.ts`): as horas vêm do banco e os preços de quem roda o relatório (`--cpu-hora`, `--gpu-hora`, `--por-milhao`). Hora de placa e preço por token são duas formas de cobrar a mesma coisa, então o total soma a CPU com **a maior das duas**, que é a conta conservadora. Sem preços informados o custo sai zero, nunca um palpite. O **custo por dossiê revisado** divide o total pelos dossiês que tiveram análise concluída *e* decisão humana: dossiê sem revisão não entra no denominador.
- **O que o instrumento não inventa**: o tempo por página não é gravado (só por arquivo), então o p95 por página continua vindo de `npm run autos:medir`, que mede fora do banco, e o relatório diz isso na saída. O instante em que a leitura de um arquivo começou também não é gravado, então o que aparece é o tempo do envio até a leitura concluída — que é o que o advogado sente — e não espera na fila. A fila de IA guarda os três instantes (pedido, início, fim), então ali espera e duração são medidas de verdade.

### Medições da Etapa 5 (01/12/2026, banco de teste desta máquina)

O relatório roda e os números fecham com o que as etapas anteriores mediram; a janela é pequena porque o banco só tem o caso sintético e as execuções de teste.

| O que | Resultado |
|---|---|
| Leitura, 7 dias | 4 arquivos, 53 páginas, 7,2 páginas/s; 0,125 s por página (p50) e 0,22 s (p95), por arquivo |
| OCR, 7 dias | 3 arquivos, 10 páginas; 4,5 s por página (p50) e 7,6 s (p95), por arquivo; 2 páginas em revisão sem conferência |
| Fila de IA, 7 dias | 10 tarefas, 1 retomada depois de abandono; a taxa de erro de 100% é das tarefas criadas nos testes com o servidor de IA fora do ar |
| Reprocessamento | 1 versão concluída, 53 de 53 páginas lidas (primeira versão lê tudo, como esperado) |
| Custo modelado a R$ 0,60/h de CPU e R$ 4,50/h de placa | R$ 4,04 de modelo (54 min de chamadas, as medições interrompidas da Etapa 3). Custo por dossiê revisado: sem denominador ainda, porque nenhum dossiê teve análise concluída **e** decisão humana |
| Contas puras do custo | Incluídas nos 22 testes de `tests/e2e/autos-rito.spec.ts` |

### Pendências da Etapa 5

1. **Medir com a GPU contratada**: as duas colunas que faltam no relatório são a duração real das análises e o custo por dossiê revisado com preço de verdade. É a mesma máquina que destrava as Etapas 3 e 4.
2. **Autos longos de verdade**: a leitura foi medida em 14.000 páginas sintéticas (Etapas 1 e 2), mas a **validação jurídica em escala** nunca rodou — quantas análises por hora uma placa aguenta, e o que acontece com a fila quando várias pessoas pedem ao mesmo tempo.
3. **Autos multimodais** (áudio e vídeo em grande escala) são questão aberta no próprio estudo (p. 84), não requisito desta etapa. Hoje o módulo aceita PDF e recusa o resto no envio, com mensagem. Antes de aceitar mídia, decidir transcrição, retenção e custo.
4. **Cargas concorrentes separadas**: o trabalhador dos autos já sai do servidor web (`AUTOS_FILA=false`) e o OCR tem vagas próprias, mas falta medir o efeito de uma ingestão grande sobre quem está usando a tela, e eventualmente limitar ingestões simultâneas por conta.
5. **Alertar antes de doer**: com o relatório pronto, o passo natural é um teto declarado por servidor (páginas por hora, análises por hora) e um aviso quando a fila passa dele.

## Depois das cinco etapas

As etapas são a sequência de validação, não o produto. O que mais trava o resto é o **M02 (compreensão documental)**: sem proposições e datas tipadas por documento não há tempo de validade (Etapa 2), nem ônus por elemento da questão (Etapa 3), nem a lista dos fatos da inicial item a item (Etapa 4), nem os detectores de cronologia do M05. Depois dele vêm a Arena completa (M06–M08) e o planejamento com opções comparáveis (M09). O piloto do estudo — contestação cível contratual no TJSP, com advogados avaliando às cegas — é o que fecha as Etapas 4 e 5 ao mesmo tempo.

## Decisões que não são técnicas

- **Política de Privacidade**: versão 2026-11-30, com a guarda dos autos, o OCR no servidor, o papel do advogado como controlador dos dados de terceiros, a retenção e a exclusão; e versão **2026-12-01**, porque a Etapa 3 passou a enviar ao modelo de IA (o local, nunca um provedor externo) o texto das páginas que a pergunta recupera — a versão anterior dizia expressamente que os autos não iam ao modelo (detalhes em AUDITORIA-JURIDICA.md). Falta a revisão por advogado(a) e, se já houver usuários quando entrar em produção, o aviso prévio de 30 dias. Avaliar também nos Termos de Uso uma declaração de acesso legítimo aos autos enviados e que a conferência automática não substitui a leitura dos autos.
- **Ligar em produção**: o módulo continua desligado em produção até `AUTOS_HABILITADO=true`, agora por infraestrutura: os originais ficam em disco, então só num servidor com disco persistente (DEPLOY.md, seção Autos do processo).
- **Retenção dos autos**: por quanto tempo os originais ficam depois de o processo ser arquivado.
- **Piloto**: o estudo sugere contestação cível contratual no TJSP. Os autos de teste devem ser sintéticos ou de casos com autorização expressa.

## Módulos do estudo e onde estão

| Módulo | Situação neste código |
|---|---|
| M01 Compilador | Etapa 1 concluída no caso sintético: ingestão, leitura nativa, OCR seletivo, âncoras, revisão humana (acima) |
| M02 Compreensão documental | Não iniciado: proposições e eventos tipados a partir das páginas lidas |
| M03 Conhecimento jurídico | Acervo existente (`src/lib/acervo`), sem vigência por data nem precedentes com inteiro teor |
| M04 Grafo | Relações candidatas entre páginas no próprio PostgreSQL (menções com validade, citações de folha), usadas na busca (Etapa 2). Faltam proposições, teses e argumentos como nós |
| M05 Investigação | Seis detectores determinísticos sobre páginas e menções, com indício, diligência e condição de descarte, decididos pelo advogado (Etapa 3). Faltam os detectores que dependem de datas tipadas por documento |
| M06–M08 Arena, perspectivas, simulador | Julgador simulado e auditor independente (cego à conclusão) na validação dos autos, com mandatos separados (Etapa 3); a auditoria de contratos já usa perspectivas. Faltam teses seladas, ciclo de oposição e simulador de cenários |
| M09 Planejamento | Roteiro do rito da contestação cível: exigências com dispositivo, consequência de ficar de fora e decisão registrada do advogado (Etapa 4). Faltam opções comparáveis, custos e critérios de abandono |
| M10 Auditoria jurídica | Conferência de citações no acervo (`src/lib/acervo/citacoes.ts`) e verificador determinístico dos autos: fonte, transcrição, valor, identificador, data, folha, ônus e cabimento, com saída por item e erro classificado por consequência (Etapa 3) |
| M11 Pesquisa | Pesquisa com IA existente (`src/lib/ai/research.ts`); comparar com o M11 do estudo (busca contrária, inteiro teor, vigência) |
| M12 Produção de peças | Fora do escopo: a IA recomenda, não redige (mudança depende dos Termos de Uso, p. 59) |
| M13 Acompanhamento | Prazos manuais existentes; sem ingestão de atos |
| M14 Aprendizagem supervisionada | Não iniciado |
| M15 Avaliação | Testes de ponta a ponta e de carga existentes; caso sintético dos autos e gabarito jurídico com oito questões, erros plantados e relatório de erros materiais por consequência (`npm run autos:avaliar`); marcos, latência de revisão e tempo ativo declarado por caso (Etapa 4) |
| M16 Governança | Papéis, auditoria, LGPD e pentest existentes; isolamento dos autos por conta coberto em teste |
