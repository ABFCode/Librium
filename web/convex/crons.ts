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

// Yesterday's reader count for the admin page's chart.
crons.daily(
	"count daily readers",
	{ hourUTC: 0, minuteUTC: 1 },
	internal.adminStats.recordYesterday,
);

export default crons;
