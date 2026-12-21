-- Existing apps must be assigned a hostname in App settings before routing.
ALTER TABLE "Service" ADD COLUMN "hostname" TEXT;
CREATE UNIQUE INDEX "Service_hostname_unique" ON "Service" ("hostname") WHERE "hostname" IS NOT NULL;
