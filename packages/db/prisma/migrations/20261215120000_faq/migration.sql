-- F-05: the FAQ as a section of the page, and «Termine» as «Kommt später».

-- AlterEnum
ALTER TYPE "page_section_kind" ADD VALUE 'events';
ALTER TYPE "page_section_kind" ADD VALUE 'faq';

-- AlterTable
ALTER TABLE "pages" ADD COLUMN     "faq_shown" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "faq_entries" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "question" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "faq_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "faq_entries_creator_id_idx" ON "faq_entries"("creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "faq_entries_creator_id_position_key" ON "faq_entries"("creator_id", "position");

-- AddForeignKey
ALTER TABLE "faq_entries" ADD CONSTRAINT "faq_entries_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "pages"("creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;



-- ── Rules Prisma cannot express ─────────────────────────────────────────

-- A question is one line, an answer free text; neither empty nor padded.
ALTER TABLE "faq_entries"
  ADD CONSTRAINT "faq_entries_position_positive" CHECK ("position" >= 0),
  ADD CONSTRAINT "faq_entries_question_length"
    CHECK (btrim("question") = "question" AND char_length("question") BETWEEN 1 AND 200
           AND position(E'\n' IN "question") = 0 AND position(E'\r' IN "question") = 0),
  -- Trimmed of any white space, line breaks included, as the API stores it.
  ADD CONSTRAINT "faq_entries_answer_length"
    CHECK ("answer" !~ '^\s' AND "answer" !~ '\s$' AND char_length("answer") BETWEEN 1 AND 2000);
