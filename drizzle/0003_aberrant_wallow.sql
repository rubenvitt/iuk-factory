CREATE TABLE `request_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`request_id` text NOT NULL,
	`author` text NOT NULL,
	`body` text NOT NULL,
	`job_id` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `request_messages_request_idx` ON `request_messages` (`request_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `requests` ADD `updated_at` integer;--> statement-breakpoint
ALTER TABLE `requests` ADD `closed_at` integer;--> statement-breakpoint
ALTER TABLE `users` ADD `ntfy_topic` text;