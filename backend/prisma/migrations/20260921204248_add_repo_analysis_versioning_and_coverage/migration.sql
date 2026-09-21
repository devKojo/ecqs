-- AlterTable
ALTER TABLE "Analysis" ADD COLUMN     "analysisVersion" TEXT,
ADD COLUMN     "coverage" JSONB,
ADD COLUMN     "repositoryCommit" TEXT,
ADD COLUMN     "samplingVersion" TEXT;

-- AlterTable
ALTER TABLE "ECQSScore" ADD COLUMN     "metricVersion" TEXT,
ADD COLUMN     "weightVersion" TEXT;

-- AlterTable
ALTER TABLE "Evaluation" ADD COLUMN     "metricVersion" TEXT,
ADD COLUMN     "weightVersion" TEXT;
