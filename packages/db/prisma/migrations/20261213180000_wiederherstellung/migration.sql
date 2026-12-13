-- Section 28 part 5: a backup made with pg_dump must restore.
--
-- pg_restore runs with an empty search_path and loads the data before the
-- triggers, but CHECK constraints are part of each table and are checked
-- while the rows are copied in. "aera_message_text" (used by the CHECKs on
-- messages and reply templates) called "aera_clean_text" without a schema,
-- inside a string body that is only parsed when it runs. With the empty
-- search_path that name was not found and the restore stopped at
-- "messages". The restore drill (tools/restore-drill.sh) found it.
--
-- Every function a constraint uses now has a SQL-standard body. Such a body
-- is parsed when the function is created: names are bound then, the
-- database records what the function depends on, and pg_dump writes the
-- names with their schema and in the right order. The functions keep their
-- names, arguments and results, so every constraint stays as it is; the
-- rules they check are word for word the same.

CREATE OR REPLACE FUNCTION "aera_valid_lines"("lines" TEXT[], "max_items" INTEGER, "max_length" INTEGER)
  RETURNS BOOLEAN LANGUAGE sql IMMUTABLE
  RETURN "lines" IS NOT NULL
    AND cardinality("lines") <= "max_items"
    AND char_length(array_to_string("lines", E'\n')) <= "max_length"
    AND NOT EXISTS (
      SELECT 1 FROM unnest("lines") AS "line"
      WHERE "line" IS NULL OR "line" = '' OR btrim("line", E' \t') <> "line"
         OR position(E'\n' IN "line") > 0 OR position(E'\r' IN "line") > 0);

CREATE OR REPLACE FUNCTION "aera_clean_text"(value text, max_length integer, one_line boolean)
  RETURNS boolean LANGUAGE sql IMMUTABLE
  RETURN char_length(value) BETWEEN 1 AND max_length
     AND value !~ '^\s' AND value !~ '\s$'
     AND position(E'\r' IN value) = 0
     AND (NOT one_line OR position(E'\n' IN value) = 0);

CREATE OR REPLACE FUNCTION "aera_message_text"(value text)
  RETURNS boolean LANGUAGE sql IMMUTABLE
  RETURN "aera_clean_text"(value, 1200, false)
     AND char_length(value) >= 2
     AND value !~ '[\x01-\x08\x0b-\x1f\x7f]';
