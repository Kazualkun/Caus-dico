CREATE TABLE "autos_arquivos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"processo_id" uuid NOT NULL,
	"importacao_id" uuid NOT NULL,
	"sha256" text NOT NULL,
	"nome" text NOT NULL,
	"evento" text,
	"ordem" integer NOT NULL,
	"tamanho" bigint NOT NULL,
	"chave_objeto" text NOT NULL,
	"paginas" integer,
	"status" text DEFAULT 'na_fila' NOT NULL,
	"paginas_lidas" integer DEFAULT 0 NOT NULL,
	"versao_leitor" text,
	"tentativas" smallint DEFAULT 0 NOT NULL,
	"batimento_em" timestamp with time zone,
	"erro" text,
	"possivel_versao_de" uuid,
	"sobreposicao" smallint,
	"metadados" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"concluido_em" timestamp with time zone,
	CONSTRAINT "autos_arquivos_processoId_sha256_unique" UNIQUE("processo_id","sha256")
);
--> statement-breakpoint
CREATE TABLE "autos_importacoes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"processo_id" uuid NOT NULL,
	"versao" integer NOT NULL,
	"chave" text NOT NULL,
	"paginas_esperadas" integer,
	"observacao" text,
	"status" text DEFAULT 'recebendo' NOT NULL,
	"criada_em" timestamp with time zone DEFAULT now() NOT NULL,
	"fechada_em" timestamp with time zone,
	"concluida_em" timestamp with time zone,
	CONSTRAINT "autos_importacoes_processoId_versao_unique" UNIQUE("processo_id","versao"),
	CONSTRAINT "autos_importacoes_userId_chave_unique" UNIQUE("user_id","chave")
);
--> statement-breakpoint
CREATE TABLE "autos_paginas" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"arquivo_id" uuid NOT NULL,
	"processo_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"numero" integer NOT NULL,
	"estado" text NOT NULL,
	"rota" text,
	"caracteres" integer DEFAULT 0 NOT NULL,
	"qualidade" smallint,
	"tem_imagem" boolean DEFAULT false NOT NULL,
	"largura" integer,
	"altura" integer,
	"rotacao" smallint,
	"folha" text,
	"documento_tribunal" text,
	"texto" text DEFAULT '' NOT NULL,
	"hash_texto" text,
	"versao_leitor" text NOT NULL,
	"erro" text,
	"lida_em" timestamp with time zone DEFAULT now() NOT NULL,
	"tsv" "tsvector" GENERATED ALWAYS AS (to_tsvector('public.pt_unaccent', texto)) STORED NOT NULL,
	CONSTRAINT "autos_paginas_arquivoId_numero_unique" UNIQUE("arquivo_id","numero")
);
--> statement-breakpoint
CREATE TABLE "autos_recebimentos" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"importacao_id" uuid NOT NULL,
	"arquivo_id" uuid NOT NULL,
	"nome_enviado" text NOT NULL,
	"evento" text,
	"resultado" text NOT NULL,
	"recebido_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "autos_recebimentos_importacaoId_arquivoId_unique" UNIQUE("importacao_id","arquivo_id")
);
--> statement-breakpoint
ALTER TABLE "autos_arquivos" ADD CONSTRAINT "autos_arquivos_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_arquivos" ADD CONSTRAINT "autos_arquivos_processo_id_processos_id_fk" FOREIGN KEY ("processo_id") REFERENCES "public"."processos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_arquivos" ADD CONSTRAINT "autos_arquivos_importacao_id_autos_importacoes_id_fk" FOREIGN KEY ("importacao_id") REFERENCES "public"."autos_importacoes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_arquivos" ADD CONSTRAINT "autos_arquivos_possivel_versao_de_autos_arquivos_id_fk" FOREIGN KEY ("possivel_versao_de") REFERENCES "public"."autos_arquivos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_importacoes" ADD CONSTRAINT "autos_importacoes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_importacoes" ADD CONSTRAINT "autos_importacoes_processo_id_processos_id_fk" FOREIGN KEY ("processo_id") REFERENCES "public"."processos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_paginas" ADD CONSTRAINT "autos_paginas_arquivo_id_autos_arquivos_id_fk" FOREIGN KEY ("arquivo_id") REFERENCES "public"."autos_arquivos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_paginas" ADD CONSTRAINT "autos_paginas_processo_id_processos_id_fk" FOREIGN KEY ("processo_id") REFERENCES "public"."processos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_paginas" ADD CONSTRAINT "autos_paginas_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_recebimentos" ADD CONSTRAINT "autos_recebimentos_importacao_id_autos_importacoes_id_fk" FOREIGN KEY ("importacao_id") REFERENCES "public"."autos_importacoes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_recebimentos" ADD CONSTRAINT "autos_recebimentos_arquivo_id_autos_arquivos_id_fk" FOREIGN KEY ("arquivo_id") REFERENCES "public"."autos_arquivos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "autos_arquivos_status_criado_em_index" ON "autos_arquivos" USING btree ("status","criado_em");--> statement-breakpoint
CREATE INDEX "autos_arquivos_processo_id_ordem_index" ON "autos_arquivos" USING btree ("processo_id","ordem");--> statement-breakpoint
CREATE INDEX "autos_importacoes_processo_id_criada_em_index" ON "autos_importacoes" USING btree ("processo_id","criada_em");--> statement-breakpoint
CREATE INDEX "autos_paginas_tsv_idx" ON "autos_paginas" USING gin ("tsv");--> statement-breakpoint
CREATE INDEX "autos_paginas_processo_id_estado_index" ON "autos_paginas" USING btree ("processo_id","estado");--> statement-breakpoint
CREATE INDEX "autos_paginas_processo_id_hash_texto_index" ON "autos_paginas" USING btree ("processo_id","hash_texto");--> statement-breakpoint
CREATE INDEX "autos_recebimentos_arquivo_id_index" ON "autos_recebimentos" USING btree ("arquivo_id");