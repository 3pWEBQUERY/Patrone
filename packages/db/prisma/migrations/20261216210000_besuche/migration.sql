-- CreateTable
CREATE TABLE "page_visit_days" (
    "creator_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "visits" INTEGER NOT NULL,

    CONSTRAINT "page_visit_days_pkey" PRIMARY KEY ("creator_id","day")
);

-- AddForeignKey
ALTER TABLE "page_visit_days" ADD CONSTRAINT "page_visit_days_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ── Hand-written rules (F-87) ─────────────────────────────────────────────

ALTER TABLE "page_visit_days"
  ADD CONSTRAINT "page_visit_days_visits" CHECK ("visits" >= 1);
