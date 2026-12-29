-- CreateEnum
CREATE TYPE "BusinessType" AS ENUM ('RESTAURANT', 'BAR', 'RESTAURANT_BAR');

-- AlterTable
ALTER TABLE "branches" ADD COLUMN     "businessType" "BusinessType" NOT NULL DEFAULT 'RESTAURANT';

-- AlterTable
ALTER TABLE "ingredients" ADD COLUMN     "bottleSize" DECIMAL(12,3);

-- AlterTable
ALTER TABLE "order_items" ADD COLUMN     "stockPerUnit" DECIMAL(12,3);

-- CreateTable
CREATE TABLE "menu_item_servings" (
    "id" TEXT NOT NULL,
    "menuItemId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "price" DECIMAL(12,2) NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "menu_item_servings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "menu_item_servings_menuItemId_name_key" ON "menu_item_servings"("menuItemId", "name");

-- AddForeignKey
ALTER TABLE "menu_item_servings" ADD CONSTRAINT "menu_item_servings_menuItemId_fkey" FOREIGN KEY ("menuItemId") REFERENCES "menu_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Bar waste reasons
ALTER TYPE "WasteReason" ADD VALUE IF NOT EXISTS 'SPILL';
ALTER TYPE "WasteReason" ADD VALUE IF NOT EXISTS 'COMPLIMENTARY';
ALTER TYPE "WasteReason" ADD VALUE IF NOT EXISTS 'STAFF_DRINK';
