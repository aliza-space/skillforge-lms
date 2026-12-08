-- CreateEnum
CREATE TYPE "SearchOutboxAction" AS ENUM ('UPSERT', 'DELETE');

-- CreateEnum
CREATE TYPE "SearchOutboxStatus" AS ENUM ('PENDING', 'PROCESSING', 'PROCESSED', 'FAILED');

-- CreateTable
CREATE TABLE "SearchOutboxEvent" (
    "id" UUID NOT NULL,
    "courseId" UUID NOT NULL,
    "action" "SearchOutboxAction" NOT NULL,
    "status" "SearchOutboxStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SearchOutboxEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SearchOutboxEvent_status_createdAt_idx" ON "SearchOutboxEvent"("status", "createdAt");

-- CreateIndex
CREATE INDEX "SearchOutboxEvent_courseId_status_idx" ON "SearchOutboxEvent"("courseId", "status");
