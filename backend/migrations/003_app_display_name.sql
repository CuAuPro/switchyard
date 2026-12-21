-- Preserve a human-readable label independently of the stable Docker identifier.
ALTER TABLE "Service" ADD COLUMN "displayName" TEXT;
UPDATE "Service" SET "displayName" = "name";
