ALTER TABLE `incidents` ADD `note` text;--> statement-breakpoint
ALTER TABLE `jobs` ADD `job_token_hash` text;--> statement-breakpoint
ALTER TABLE `jobs` ADD `finalized` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Bestehende Endzustände haben ihre Finish-Hooks schon hinter sich.
UPDATE `jobs` SET `finalized` = 1 WHERE `status` IN ('done', 'failed', 'cancelled');