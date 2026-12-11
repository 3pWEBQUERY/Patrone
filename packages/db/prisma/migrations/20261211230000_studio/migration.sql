-- The notes the team keeps about its members (ST-4).
-- CreateTable
CREATE TABLE "member_notes" (
    "creator_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "updated_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "member_notes_pkey" PRIMARY KEY ("creator_id","user_id")
);

-- CreateIndex
CREATE INDEX "member_notes_user_id_idx" ON "member_notes"("user_id");

-- CreateIndex
CREATE INDEX "member_notes_updated_by_user_id_idx" ON "member_notes"("updated_by_user_id");

-- AddForeignKey
ALTER TABLE "member_notes" ADD CONSTRAINT "member_notes_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "member_notes" ADD CONSTRAINT "member_notes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "member_notes" ADD CONSTRAINT "member_notes_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ── Rules Prisma cannot express ─────────────────────────────────────────

-- Trimmed, never empty (an empty note is no row), at most 600 characters,
-- line breaks as LF only.
ALTER TABLE "member_notes"
  ADD CONSTRAINT "member_notes_text_valid"
    CHECK (char_length("text") BETWEEN 1 AND 600
           AND "text" !~ '^\s' AND "text" !~ '\s$'
           AND position(E'\r' IN "text") = 0);
