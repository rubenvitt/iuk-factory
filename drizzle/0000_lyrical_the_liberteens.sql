CREATE TABLE `actions_log` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`action` text NOT NULL,
	`args` text NOT NULL,
	`exit_code` integer,
	`at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `alerts` (
	`id` text PRIMARY KEY NOT NULL,
	`incident_id` text NOT NULL,
	`source` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`received_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `incidents` (
	`id` text PRIMARY KEY NOT NULL,
	`fingerprint` text NOT NULL,
	`source` text NOT NULL,
	`title` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`last_job_at` integer
);
--> statement-breakpoint
CREATE INDEX `incidents_fingerprint_idx` ON `incidents` (`fingerprint`);--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`role` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`outcome` text,
	`summary` text,
	`payload` text DEFAULT '{}' NOT NULL,
	`result` text,
	`resume_at` integer,
	`heartbeat_at` integer,
	`created_at` integer NOT NULL,
	`started_at` integer,
	`finished_at` integer,
	`cost_usd` real,
	`incident_id` text,
	`request_id` text
);
--> statement-breakpoint
CREATE INDEX `jobs_status_role_idx` ON `jobs` (`status`,`role`);--> statement-breakpoint
CREATE TABLE `requests` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`title` text NOT NULL,
	`description` text NOT NULL,
	`module` text,
	`status` text DEFAULT 'queued' NOT NULL,
	`reason` text,
	`pr_url` text,
	`refunded` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`week_key` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `requests_user_week_idx` ON `requests` (`user_id`,`week_key`);--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`secret` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`name` text NOT NULL,
	`groups` text DEFAULT '[]' NOT NULL,
	`quota_override` integer,
	`blocked` integer DEFAULT 0 NOT NULL,
	`last_seen_at` integer
);
