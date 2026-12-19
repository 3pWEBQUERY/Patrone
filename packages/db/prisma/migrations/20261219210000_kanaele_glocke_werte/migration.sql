-- The bell's two kinds for channels (F-98): their own migration, since a
-- value added to an enum is used only once its transaction is done.
ALTER TYPE "bell_kind" ADD VALUE 'channel_mention';
ALTER TYPE "bell_kind" ADD VALUE 'channel_reply';
