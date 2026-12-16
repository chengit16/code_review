-- CreateEnum
CREATE TYPE "ReasoningEffort" AS ENUM ('NONE', 'LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "ReviewRunMode" AS ENUM ('SHADOW', 'PRIMARY');

-- CreateEnum
CREATE TYPE "ReviewRunStatus" AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "FindingSeverity" AS ENUM ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO');

-- CreateTable
CREATE TABLE "agent_schemes" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "modelName" TEXT NOT NULL,
    "baseUrl" TEXT,
    "apiKeyEnvVar" TEXT NOT NULL DEFAULT 'MASTRA_DEFAULT_API_KEY',
    "reasoningEffort" "ReasoningEffort" NOT NULL DEFAULT 'MEDIUM',
    "systemPrompt" TEXT NOT NULL,
    "maxSteps" INTEGER NOT NULL DEFAULT 6,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "agent_schemes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_review_runs" (
    "id" TEXT NOT NULL,
    "schemeId" TEXT NOT NULL,
    "repositoryPath" TEXT NOT NULL,
    "mrIid" INTEGER,
    "commitSha" TEXT NOT NULL,
    "sourceBranch" TEXT,
    "targetBranch" TEXT,
    "diffContent" TEXT NOT NULL,
    "mode" "ReviewRunMode" NOT NULL DEFAULT 'SHADOW',
    "status" "ReviewRunStatus" NOT NULL DEFAULT 'QUEUED',
    "legacyJobId" TEXT,
    "summary" TEXT,
    "errorMessage" TEXT,
    "modelUsed" TEXT,
    "promptTokens" INTEGER,
    "completionTokens" INTEGER,
    "durationMs" INTEGER,
    "workerId" TEXT,
    "leaseExpiresAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_review_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_review_findings" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "lineStart" INTEGER,
    "lineEnd" INTEGER,
    "severity" "FindingSeverity" NOT NULL,
    "category" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "suggestion" TEXT,
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0.8,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_review_findings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agent_schemes_name_key" ON "agent_schemes"("name");

-- CreateIndex
CREATE INDEX "agent_schemes_isActive_isDefault_idx" ON "agent_schemes"("isActive", "isDefault");

-- CreateIndex
CREATE INDEX "agent_review_runs_status_createdAt_idx" ON "agent_review_runs"("status", "createdAt");

-- CreateIndex
CREATE INDEX "agent_review_runs_repositoryPath_mrIid_idx" ON "agent_review_runs"("repositoryPath", "mrIid");

-- CreateIndex
CREATE INDEX "agent_review_runs_legacyJobId_idx" ON "agent_review_runs"("legacyJobId");

-- CreateIndex
CREATE INDEX "agent_review_runs_schemeId_idx" ON "agent_review_runs"("schemeId");

-- CreateIndex
CREATE INDEX "agent_review_findings_runId_severity_idx" ON "agent_review_findings"("runId", "severity");

-- AddForeignKey
ALTER TABLE "agent_review_runs" ADD CONSTRAINT "agent_review_runs_schemeId_fkey" FOREIGN KEY ("schemeId") REFERENCES "agent_schemes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_review_findings" ADD CONSTRAINT "agent_review_findings_runId_fkey" FOREIGN KEY ("runId") REFERENCES "agent_review_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
