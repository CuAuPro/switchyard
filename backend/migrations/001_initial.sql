CREATE TABLE "User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'viewer',
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL
);

CREATE TABLE "Service" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "repositoryUrl" TEXT,
    "activeTrafficId" TEXT,
    "healthEndpoint" TEXT,
    "healthCheckMode" TEXT NOT NULL DEFAULT 'container',
    "registryHost" TEXT,
    "registryUsername" TEXT,
    "registryPassword" TEXT,
    "autoFailover" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL
);

CREATE TABLE "ServiceEnvironment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "serviceId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "targetUrl" TEXT NOT NULL,
    "dockerImage" TEXT,
    "revision" TEXT,
    "releaseId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'unknown',
    "lastCheckAt" TEXT,
    "lastLatencyMs" INTEGER,
    "metadata" TEXT,
    CONSTRAINT "ServiceEnvironment_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "Deployment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "serviceId" TEXT NOT NULL,
    "environmentId" TEXT,
    "version" TEXT NOT NULL,
    "artifactUrl" TEXT,
    "dockerImage" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "initiatedById" TEXT,
    "metadata" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "completedAt" TEXT,
    CONSTRAINT "Deployment_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Deployment_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "ServiceEnvironment" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Deployment_initiatedById_fkey" FOREIGN KEY ("initiatedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "SwitchEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "serviceId" TEXT NOT NULL,
    "fromLabel" TEXT,
    "fromReleaseId" TEXT,
    "toLabel" TEXT NOT NULL,
    "reason" TEXT,
    "initiatedBy" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "SwitchEvent_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "ActivityEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "serviceId" TEXT NOT NULL,
    "environmentId" TEXT,
    "actorId" TEXT,
    "actorRole" TEXT,
    "type" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "metadata" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "ActivityEvent_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ActivityEvent_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "ServiceEnvironment" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "Operation" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "serviceId" TEXT NOT NULL REFERENCES "Service"(id) ON DELETE CASCADE,
    "kind" TEXT NOT NULL,
    "slot" TEXT,
    "status" TEXT NOT NULL,
    "step" TEXT NOT NULL,
    "error" TEXT,
    "createdAt" TEXT NOT NULL,
    "updatedAt" TEXT NOT NULL
);

CREATE TABLE "ResourceSample" (
    "serviceId" TEXT NOT NULL REFERENCES "Service"(id) ON DELETE CASCADE,
    "sampledAt" INTEGER NOT NULL,
    "slots" TEXT NOT NULL,
    PRIMARY KEY ("serviceId", "sampledAt")
);

CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

CREATE UNIQUE INDEX "Service_name_key" ON "Service"("name");

CREATE UNIQUE INDEX "Service_activeTrafficId_key" ON "Service"("activeTrafficId");

CREATE UNIQUE INDEX "ServiceEnvironment_serviceId_label_key" ON "ServiceEnvironment"("serviceId", "label");

CREATE UNIQUE INDEX "ServiceEnvironment_active_key" ON "ServiceEnvironment"("serviceId") WHERE "isActive" = 1;
CREATE INDEX "Deployment_serviceId_createdAt_idx" ON "Deployment"("serviceId", "createdAt" DESC);
CREATE INDEX "ActivityEvent_serviceId_createdAt_idx" ON "ActivityEvent"("serviceId", "createdAt" DESC);
CREATE UNIQUE INDEX "Operation_pending" ON "Operation"("serviceId") WHERE "status" = 'pending';
CREATE INDEX "Operation_history" ON "Operation"("serviceId", "createdAt" DESC);
CREATE INDEX "ResourceSample_retention" ON "ResourceSample"("sampledAt");
