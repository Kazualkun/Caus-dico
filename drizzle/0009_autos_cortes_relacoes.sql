CREATE TABLE "autos_consultas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"processo_id" uuid NOT NULL,
	"consulta" text NOT NULL,
	"corte" timestamp with time zone NOT NULL,
	"versoes" jsonb NOT NULL,
	"resultado" jsonb NOT NULL,
	"impressao" text NOT NULL,
	"criada_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "autos_mencoes" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"pagina_id" bigint NOT NULL,
	"processo_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"tipo" text NOT NULL,
	"chave" text NOT NULL,
	"rotulo" text NOT NULL,
	"versao" text NOT NULL,
	"valida_de" timestamp with time zone DEFAULT now() NOT NULL,
	"valida_ate" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "autos_paginas" ADD COLUMN "registrada_em" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "autos_paginas" ADD COLUMN "mencoes_versao" text;--> statement-breakpoint
ALTER TABLE "autos_consultas" ADD CONSTRAINT "autos_consultas_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_consultas" ADD CONSTRAINT "autos_consultas_processo_id_processos_id_fk" FOREIGN KEY ("processo_id") REFERENCES "public"."processos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_mencoes" ADD CONSTRAINT "autos_mencoes_pagina_id_autos_paginas_id_fk" FOREIGN KEY ("pagina_id") REFERENCES "public"."autos_paginas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_mencoes" ADD CONSTRAINT "autos_mencoes_processo_id_processos_id_fk" FOREIGN KEY ("processo_id") REFERENCES "public"."processos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autos_mencoes" ADD CONSTRAINT "autos_mencoes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "autos_consultas_processo_id_criada_em_index" ON "autos_consultas" USING btree ("processo_id","criada_em");--> statement-breakpoint
CREATE INDEX "autos_mencoes_pagina_id_index" ON "autos_mencoes" USING btree ("pagina_id");--> statement-breakpoint
CREATE INDEX "autos_mencoes_vigentes_idx" ON "autos_mencoes" USING btree ("processo_id","tipo","chave") WHERE valida_ate is null;--> statement-breakpoint
CREATE INDEX "autos_mencoes_processo_id_valida_de_index" ON "autos_mencoes" USING btree ("processo_id","valida_de");--> statement-breakpoint
-- Páginas lidas antes desta migração: o registro passa a ser a leitura mais antiga conhecida.
UPDATE "autos_paginas" p
   SET "registrada_em" = least(p."lida_em",
         coalesce((SELECT min(l."criada_em") FROM "autos_leituras" l WHERE l."pagina_id" = p."id") - interval '1 millisecond', p."lida_em"));--> statement-breakpoint
-- Páginas que já tinham outra leitura (OCR, revisão): a leitura nativa entra no histórico.
INSERT INTO "autos_leituras" ("pagina_id", "rota", "versao", "estado", "texto", "vigente", "criada_em")
SELECT p."id", 'nativa', 'nativa-1',
       CASE WHEN p."texto_nativo" IS NOT NULL THEN (CASE WHEN p."tem_imagem" THEN 'aguarda_ocr' ELSE 'suspeita' END)
            WHEN p."revisada_em" IS NOT NULL THEN 'suspeita'
            ELSE p."estado" END,
       coalesce(p."texto_nativo", p."texto"), true, p."registrada_em"
  FROM "autos_paginas" p
 WHERE EXISTS (SELECT 1 FROM "autos_leituras" l WHERE l."pagina_id" = p."id")
   AND NOT EXISTS (SELECT 1 FROM "autos_leituras" l WHERE l."pagina_id" = p."id" AND l."rota" = 'nativa');--> statement-breakpoint
-- As páginas dos autos como eram conhecidas num instante (tempo de registro): só as
-- registradas até o corte, cada uma com a última leitura adotada até ele (nativa, OCR
-- ou revisão). Sem histórico, a leitura vigente é a nativa, que está na própria página.
CREATE OR REPLACE FUNCTION public.autos_paginas_no_corte(p_processo uuid, p_usuario uuid, p_corte timestamptz)
RETURNS TABLE (id bigint, arquivo_id uuid, numero integer, folha text, documento_tribunal text,
               estado text, rota text, texto text, leitura_id bigint, tsv tsvector)
LANGUAGE sql STABLE AS $$
  SELECT p.id, p.arquivo_id, p.numero, p.folha, p.documento_tribunal,
         coalesce(l.estado, p.estado), coalesce(l.rota, p.rota), coalesce(l.texto, p.texto), l.id,
         CASE WHEN l.id IS NULL THEN p.tsv ELSE to_tsvector('public.pt_unaccent', l.texto) END
    FROM public.autos_paginas p
    LEFT JOIN LATERAL (
      SELECT x.id, x.estado, x.rota, x.texto
        FROM public.autos_leituras x
       WHERE x.pagina_id = p.id AND x.vigente AND x.criada_em <= p_corte
       ORDER BY x.criada_em DESC, x.id DESC
       LIMIT 1) l ON true
   WHERE p.processo_id = p_processo AND p.user_id = p_usuario AND p.registrada_em <= p_corte
$$;
