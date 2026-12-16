-- F-43: a picture in a post can have a description for screen readers.
-- One trimmed line of 1 to 300 characters; null without one.
ALTER TABLE "post_media" ADD COLUMN "description" TEXT;

ALTER TABLE "post_media"
  ADD CONSTRAINT "post_media_description_line" CHECK (
    "description" IS NULL OR (
      char_length("description") BETWEEN 1 AND 300
      AND "description" = btrim("description")
      AND "description" !~ '[\r\n\t]'
    )
  );
