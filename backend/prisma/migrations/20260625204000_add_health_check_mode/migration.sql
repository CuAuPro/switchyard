ALTER TABLE "Service" ADD COLUMN "healthCheckMode" TEXT NOT NULL DEFAULT 'container';

UPDATE "Service"
SET "healthCheckMode" = CASE
  WHEN "healthEndpoint" IS NOT NULL AND TRIM("healthEndpoint") <> '' THEN 'endpoint'
  ELSE 'container'
END;
