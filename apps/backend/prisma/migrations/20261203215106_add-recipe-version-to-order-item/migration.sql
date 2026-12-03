-- Add recipeVersion to OrderItem, snapshotting the active ProductRecipe version at sale time.
-- Nullable so existing orders keep working (null = recipe not recorded).
ALTER TABLE "order_items" ADD COLUMN "recipe_version" integer;
