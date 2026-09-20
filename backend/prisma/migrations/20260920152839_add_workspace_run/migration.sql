-- CreateTable
CREATE TABLE "WorkspaceRun" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sourceA" JSONB,
    "sourceB" JSONB,
    "result" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkspaceRun_pkey" PRIMARY KEY ("id")
);
