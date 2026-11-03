-- AlterTable: denormalised score and scoring-policy version for Workspace runs (traceability spec, Phase A).
ALTER TABLE "WorkspaceRun" ADD COLUMN     "metricVersion" TEXT,
ADD COLUMN     "score" DOUBLE PRECISION;

-- Backfill the score for existing static runs from the stored result, using the same expression the dashboard
-- analytics used before this column existed, so old runs keep appearing in Best, Latest and the trend.
-- metricVersion is left NULL for these rows: they predate metric version 1.2.0 and are shown as not comparable.
UPDATE "WorkspaceRun"
SET "score" = ("result"->'ecqs'->>'score')::double precision
WHERE "kind" = 'static'
  AND "score" IS NULL
  AND jsonb_typeof("result"->'ecqs'->'score') = 'number';

-- CreateIndex
CREATE INDEX "WorkspaceRun_userId_deletedAt_createdAt_idx" ON "WorkspaceRun"("userId", "deletedAt", "createdAt");
