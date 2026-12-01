CREATE TABLE "WeeklyReceivableSetting" (
 "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'default',
 "enabled" BOOLEAN NOT NULL DEFAULT true,
 "managerIds" TEXT NOT NULL DEFAULT '[]',
 "scheduleTime" TEXT NOT NULL DEFAULT '09:00',
 "version" INTEGER NOT NULL DEFAULT 1,
 "updatedById" TEXT,
 "updatedAt" DATETIME NOT NULL
);
CREATE TABLE "WeeklyReceivableRun" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "weekKey" TEXT NOT NULL,
 "recipientId" TEXT NOT NULL,
 "scope" TEXT NOT NULL,
 "snapshot" TEXT NOT NULL,
 "reminderId" TEXT,
 "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "WeeklyReceivableRun_weekKey_recipientId_key" ON "WeeklyReceivableRun"("weekKey", "recipientId");
