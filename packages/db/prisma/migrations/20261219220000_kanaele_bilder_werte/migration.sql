-- Pictures of channel messages (F-98): their own migration, since a value
-- added to an enum is used only once its transaction is done.
ALTER TYPE "media_purpose" ADD VALUE 'channel_image';
