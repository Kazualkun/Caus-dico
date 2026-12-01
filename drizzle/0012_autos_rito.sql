CREATE TABLE "autos_piloto" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"processo_id" uuid NOT NULL,
	"rito" text NOT NULL,
	"minutos_ativos" integer,
	"observacao" text,
	"anotado_em" timestamp with time zone,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "autos_piloto_processoId_rito_unique" UNIQUE("processo_id","rito")
);
--> statement-breakpoint
CREATE TABLE "autos_roteiro" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"processo_id" uuid NOT NULL,
	"rito" text NOT NULL,
	"exigencia" text NOT NULL,
	"estado" text DEFAULT 'pendente' NOT NULL,
	"justificativa" text,
	"vinculos" jsonb DEFAULT '{"questoes":[],"achados":[]}'::jsonb NOT NULL,
	"decidido_por" uuid,
	"decidido_em" timestamp with time zone,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "autos_roteiro_processoId_rito_exigencia_unique" UNIQUE("processo_id","rito","exigencia")
);
--> statement-breakpoint
ALTER TABLE "autos_piloto" ADD CONSTRAINT "autos_piloto_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_piloto" ADD CONSTRAINT "autos_piloto_processo_id_processos_id_fk" FOREIGN KEY ("processo_id") REFERENCES "public"."processos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_roteiro" ADD CONSTRAINT "autos_roteiro_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_roteiro" ADD CONSTRAINT "autos_roteiro_processo_id_processos_id_fk" FOREIGN KEY ("processo_id") REFERENCES "public"."processos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_roteiro" ADD CONSTRAINT "autos_roteiro_decidido_por_users_id_fk" FOREIGN KEY ("decidido_por") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "autos_roteiro_processo_id_estado_index" ON "autos_roteiro" USING btree ("processo_id","estado");