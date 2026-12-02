-- Support multiple points of contact per client and assign one POC to each job.
CREATE TABLE "ClientPOC" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "designation" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ClientPOC_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "Job" ADD COLUMN "pocId" TEXT;

-- Preserve the existing single contact fields as a primary POC.
INSERT INTO "ClientPOC" ("id", "clientId", "name", "email", "phone", "isPrimary")
SELECT 'legacy_poc_' || "id", "id", "contact", "email", "phone", true
FROM "Client"
WHERE COALESCE(NULLIF("contact", ''), NULLIF("email", ''), NULLIF("phone", '')) IS NOT NULL;

CREATE INDEX "ClientPOC_clientId_idx" ON "ClientPOC"("clientId");

ALTER TABLE "ClientPOC"
ADD CONSTRAINT "ClientPOC_clientId_fkey"
FOREIGN KEY ("clientId") REFERENCES "Client"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Job"
ADD CONSTRAINT "Job_pocId_fkey"
FOREIGN KEY ("pocId") REFERENCES "ClientPOC"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
