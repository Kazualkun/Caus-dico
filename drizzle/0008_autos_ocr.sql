CREATE TABLE "autos_leituras" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"pagina_id" bigint NOT NULL,
	"rota" text NOT NULL,
	"versao" text NOT NULL,
	"estado" text NOT NULL,
	"texto" text DEFAULT '' NOT NULL,
	"confianca" smallint,
	"vigente" boolean DEFAULT false NOT NULL,
	"detalhes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"autor_id" uuid,
	"criada_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "autos_arquivos" ADD COLUMN "ocr_status" text;--> statement-breakpoint
ALTER TABLE "autos_arquivos" ADD COLUMN "ocr_paginas" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "autos_arquivos" ADD COLUMN "ocr_feitas" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "autos_arquivos" ADD COLUMN "ocr_tentativas" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "autos_arquivos" ADD COLUMN "ocr_batimento_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "autos_arquivos" ADD COLUMN "ocr_erro" text;--> statement-breakpoint
ALTER TABLE "autos_paginas" ADD COLUMN "ocr" text;--> statement-breakpoint
ALTER TABLE "autos_paginas" ADD COLUMN "confianca" smallint;--> statement-breakpoint
ALTER TABLE "autos_paginas" ADD COLUMN "texto_nativo" text;--> statement-breakpoint
ALTER TABLE "autos_paginas" ADD COLUMN "divergencias" jsonb;--> statement-breakpoint
ALTER TABLE "autos_paginas" ADD COLUMN "revisada_por" uuid;--> statement-breakpoint
ALTER TABLE "autos_paginas" ADD COLUMN "revisada_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "autos_leituras" ADD CONSTRAINT "autos_leituras_pagina_id_autos_paginas_id_fk" FOREIGN KEY ("pagina_id") REFERENCES "public"."autos_paginas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_leituras" ADD CONSTRAINT "autos_leituras_autor_id_users_id_fk" FOREIGN KEY ("autor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "autos_leituras_pagina_id_criada_em_index" ON "autos_leituras" USING btree ("pagina_id","criada_em");--> statement-breakpoint
ALTER TABLE "autos_paginas" ADD CONSTRAINT "autos_paginas_revisada_por_users_id_fk" FOREIGN KEY ("revisada_por") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "autos_arquivos_ocr_status_criado_em_index" ON "autos_arquivos" USING btree ("ocr_status","criado_em");--> statement-breakpoint
-- Autos lidos antes do OCR seletivo: as páginas digitalizadas e duvidosas entram na fila do OCR.
UPDATE "autos_paginas" SET "ocr" = 'na_fila' WHERE "estado" IN ('aguarda_ocr', 'suspeita') AND "ocr" IS NULL;--> statement-breakpoint
UPDATE "autos_arquivos" a
   SET "ocr_status" = 'na_fila',
       "ocr_paginas" = (SELECT count(*) FROM "autos_paginas" p WHERE p."arquivo_id" = a."id" AND p."ocr" = 'na_fila')
 WHERE a."status" = 'concluido'
   AND EXISTS (SELECT 1 FROM "autos_paginas" p WHERE p."arquivo_id" = a."id" AND p."ocr" = 'na_fila');
