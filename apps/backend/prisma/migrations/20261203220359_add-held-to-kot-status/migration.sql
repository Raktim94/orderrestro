-- Add HELD status to KotStatus enum for course pacing / hold-fire controls.
-- HELD sits between NEW and ACCEPTED: ticket is accepted by the system but
-- withheld from the kitchen until explicitly fired.
ALTER TYPE "KotStatus" ADD VALUE 'HELD' AFTER 'NEW';
