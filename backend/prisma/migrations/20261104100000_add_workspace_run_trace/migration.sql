-- AlterTable
ALTER TABLE "WorkspaceRun" ADD COLUMN "trace" JSONB,
ADD COLUMN "traceRootHash" TEXT;
