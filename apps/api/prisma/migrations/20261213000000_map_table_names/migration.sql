-- RenameTable
ALTER TABLE "User" RENAME TO "users";
ALTER TABLE "users" RENAME CONSTRAINT "User_pkey" TO "users_pkey";
ALTER INDEX "User_email_key" RENAME TO "users_email_key";

-- RenameTable
ALTER TABLE "Note" RENAME TO "notes";
ALTER TABLE "notes" RENAME CONSTRAINT "Note_pkey" TO "notes_pkey";
ALTER INDEX "Note_createdAt_idx" RENAME TO "notes_createdAt_idx";
