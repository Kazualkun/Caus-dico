CREATE TABLE "autos_achados" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"processo_id" uuid NOT NULL,
	"detector" text NOT NULL,
	"chave" text NOT NULL,
	"titulo" text NOT NULL,
	"indicio" text NOT NULL,
	"diligencia" text NOT NULL,
	"descarte" text NOT NULL,
	"prioridade" smallint DEFAULT 1 NOT NULL,
	"paginas" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"versao" text NOT NULL,
	"estado" text DEFAULT 'aberto' NOT NULL,
	"justificativa" text,
	"decidido_por" uuid,
	"decidido_em" timestamp with time zone,
	"sinal_ativo" boolean DEFAULT true NOT NULL,
	"visto_em" timestamp with time zone DEFAULT now() NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "autos_achados_processoId_detector_chave_unique" UNIQUE("processo_id","detector","chave")
);
--> statement-breakpoint
CREATE TABLE "autos_analises" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"questao_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"processo_id" uuid NOT NULL,
	"corte" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'na_fila' NOT NULL,
	"progresso" text,
	"erro" text,
	"decisao" text,
	"resposta" jsonb,
	"conferencias" jsonb,
	"erros" jsonb,
	"criterios" jsonb,
	"escopo" jsonb,
	"versoes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"impressao" text,
	"modelo" text,
	"criada_em" timestamp with time zone DEFAULT now() NOT NULL,
	"concluida_em" timestamp with time zone,
	"duracao_ms" integer
);
--> statement-breakpoint
CREATE TABLE "autos_questoes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"processo_id" uuid NOT NULL,
	"pergunta" text NOT NULL,
	"polo" text NOT NULL,
	"rito" text NOT NULL,
	"ato" text DEFAULT 'nenhum' NOT NULL,
	"criada_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "autos_achados" ADD CONSTRAINT "autos_achados_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_achados" ADD CONSTRAINT "autos_achados_processo_id_processos_id_fk" FOREIGN KEY ("processo_id") REFERENCES "public"."processos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_achados" ADD CONSTRAINT "autos_achados_decidido_por_users_id_fk" FOREIGN KEY ("decidido_por") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_analises" ADD CONSTRAINT "autos_analises_questao_id_autos_questoes_id_fk" FOREIGN KEY ("questao_id") REFERENCES "public"."autos_questoes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_analises" ADD CONSTRAINT "autos_analises_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_analises" ADD CONSTRAINT "autos_analises_processo_id_processos_id_fk" FOREIGN KEY ("processo_id") REFERENCES "public"."processos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_questoes" ADD CONSTRAINT "autos_questoes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_questoes" ADD CONSTRAINT "autos_questoes_processo_id_processos_id_fk" FOREIGN KEY ("processo_id") REFERENCES "public"."processos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "autos_achados_processo_id_estado_prioridade_index" ON "autos_achados" USING btree ("processo_id","estado","prioridade");--> statement-breakpoint
CREATE INDEX "autos_analises_questao_id_criada_em_index" ON "autos_analises" USING btree ("questao_id","criada_em");--> statement-breakpoint
CREATE INDEX "autos_analises_processo_id_criada_em_index" ON "autos_analises" USING btree ("processo_id","criada_em");--> statement-breakpoint
CREATE INDEX "autos_questoes_processo_id_criada_em_index" ON "autos_questoes" USING btree ("processo_id","criada_em");--> statement-breakpoint
CREATE INDEX "autos_questoes_user_id_criada_em_index" ON "autos_questoes" USING btree ("user_id","criada_em");