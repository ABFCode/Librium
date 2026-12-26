import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Daily orphaned-R2-object sweep — reclaims uploaded-but-never-attached
// objects so the storage quota's accounting matches the bucket over time.
crons.daily(
	"sweep orphaned objects",
	{ hourUTC: 9, minuteUTC: 0 },
	internal.maintenance.sweepOrphanedObjects,
);

// Sent emails hold an address and often a password link, so none is kept long.
crons.daily(
	"delete old emails",
	{ hourUTC: 9, minuteUTC: 30 },
	internal.email.deleteOldEmails,
);

crons.daily(
	"delete old error reports",
	{ hourUTC: 10, minuteUTC: 0 },
	internal.deviceLog.deleteOld,
);

export default crons;
