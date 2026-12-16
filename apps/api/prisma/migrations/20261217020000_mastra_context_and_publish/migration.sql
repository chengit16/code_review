-- AlterTable
ALTER TABLE "agent_review_runs"
    ADD COLUMN "reviewRulesText" TEXT,
    ADD COLUMN "contextFilesJson" TEXT,
    ADD COLUMN "publicationStatus" TEXT NOT NULL DEFAULT 'SKIPPED',
    ADD COLUMN "publicationMessage" TEXT,
    ADD COLUMN "publishedAt" TIMESTAMP(3);
