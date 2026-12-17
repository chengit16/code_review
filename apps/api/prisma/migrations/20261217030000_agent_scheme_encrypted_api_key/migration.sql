-- AlterTable
ALTER TABLE "agent_schemes"
ADD COLUMN "apiKeyCiphertext" TEXT,
ADD COLUMN "apiKeyMask" TEXT;
