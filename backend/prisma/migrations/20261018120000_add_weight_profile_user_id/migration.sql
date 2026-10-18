-- Weight profiles become per-user. Rows created before this migration were shared by everyone,
-- so they are handed to the oldest account (the original owner of the installation).
ALTER TABLE "AnalysisConfiguration" ADD COLUMN "userId" TEXT;

UPDATE "AnalysisConfiguration"
SET "userId" = (SELECT "id" FROM "User" ORDER BY "createdAt" ASC LIMIT 1)
WHERE "userId" IS NULL;

CREATE INDEX "AnalysisConfiguration_userId_idx" ON "AnalysisConfiguration"("userId");
