import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getViewerUserId, requireViewerUserId } from "./authHelpers";
import {
	cleanDeviceId,
	isRepeat,
	nextServerVersion,
	rejectsStaleBase,
} from "./syncVersion";

const fields = [
	"fontScale",
	"lineHeight",
	"contentWidth",
	"theme",
	"fontFamily",
	"paragraphs",
] as const;
type SettingField = (typeof fields)[number];
type SettingsValues = {
	fontScale: number;
	lineHeight: number;
	contentWidth: number;
	theme: string;
	fontFamily: string;
	paragraphs: string;
};
type SettingsVersions = Record<SettingField, number>;
type SettingsAccepted = Record<SettingField, boolean>;

const defaults: SettingsValues = {
	fontScale: 0,
	lineHeight: 1.7,
	contentWidth: 720,
	theme: "night",
	fontFamily: "serif",
	paragraphs: "spaced",
};

const versionKeys = {
	fontScale: "fontScaleUpdatedAt",
	lineHeight: "lineHeightUpdatedAt",
	contentWidth: "contentWidthUpdatedAt",
	theme: "themeUpdatedAt",
	fontFamily: "fontFamilyUpdatedAt",
	paragraphs: "paragraphsUpdatedAt",
} as const;

const clamp = (value: number, min: number, max: number) =>
	Math.min(Math.max(value, min), max);

const normalize = {
	fontScale: (value: number) => clamp(value, -2, 10),
	lineHeight: (value: number) => clamp(value, 1.4, 2.4),
	contentWidth: (value: number) => clamp(value, 520, 960),
	theme: (value: string) =>
		["night", "paper", "sepia", "black"].includes(value) ? value : "night",
	fontFamily: (value: string) =>
		["serif", "sans", "clear"].includes(value) ? value : "serif",
	paragraphs: (value: string) => (value === "indented" ? value : "spaced"),
};

export const getByUser = query({
	args: {},
	handler: async (ctx) => {
		const userId = await getViewerUserId(ctx);
		if (!userId) {
			return null;
		}
		return await ctx.db
			.query("userSettings")
			.withIndex("by_user", (q) => q.eq("userId", userId))
			.first();
	},
});

export const upsert = mutation({
	args: {
		fontScale: v.optional(v.number()),
		lineHeight: v.optional(v.number()),
		contentWidth: v.optional(v.number()),
		theme: v.optional(v.string()),
		fontFamily: v.optional(v.string()),
		paragraphs: v.optional(v.string()),
		baseVersions: v.optional(
			v.object({
				fontScale: v.optional(v.number()),
				lineHeight: v.optional(v.number()),
				contentWidth: v.optional(v.number()),
				theme: v.optional(v.number()),
				fontFamily: v.optional(v.number()),
				paragraphs: v.optional(v.number()),
			}),
		),
		edits: v.optional(
			v.object({
				fontScale: v.optional(v.number()),
				lineHeight: v.optional(v.number()),
				contentWidth: v.optional(v.number()),
				theme: v.optional(v.number()),
				fontFamily: v.optional(v.number()),
				paragraphs: v.optional(v.number()),
			}),
		),
		deviceId: v.optional(v.string()),
	},
	handler: async (ctx, args) => {
		const userId = await requireViewerUserId(ctx);
		const deviceId = cleanDeviceId(args.deviceId);
		const existing = await ctx.db
			.query("userSettings")
			.withIndex("by_user", (q) => q.eq("userId", userId))
			.first();

		if (!existing) {
			const now = nextServerVersion(0);
			const settings: SettingsValues = {
				fontScale: normalize.fontScale(args.fontScale ?? defaults.fontScale),
				lineHeight: normalize.lineHeight(
					args.lineHeight ?? defaults.lineHeight,
				),
				contentWidth: normalize.contentWidth(
					args.contentWidth ?? defaults.contentWidth,
				),
				theme: normalize.theme(args.theme ?? defaults.theme),
				fontFamily: normalize.fontFamily(
					args.fontFamily ?? defaults.fontFamily,
				),
				paragraphs: normalize.paragraphs(
					args.paragraphs ?? defaults.paragraphs,
				),
			};
			const serverVersions = Object.fromEntries(
				fields.map((field) => [field, args[field] === undefined ? 0 : now]),
			) as SettingsVersions;
			const accepted = Object.fromEntries(
				fields.map((field) => [field, args[field] !== undefined]),
			) as SettingsAccepted;
			const fieldDeviceIds =
				deviceId === undefined
					? undefined
					: (Object.fromEntries(
							fields
								.filter((field) => args[field] !== undefined)
								.map((field) => [field, deviceId]),
						) as Partial<Record<SettingField, string>>);
			await ctx.db.insert("userSettings", {
				userId,
				...settings,
				fontScaleUpdatedAt: serverVersions.fontScale,
				lineHeightUpdatedAt: serverVersions.lineHeight,
				contentWidthUpdatedAt: serverVersions.contentWidth,
				themeUpdatedAt: serverVersions.theme,
				fontFamilyUpdatedAt: serverVersions.fontFamily,
				paragraphsUpdatedAt: serverVersions.paragraphs,
				fieldDeviceIds,
				fieldEdits: args.edits,
				updatedAt: now,
			});
			return { accepted, serverVersions, settings };
		}

		const settings: SettingsValues = {
			fontScale: existing.fontScale,
			lineHeight: existing.lineHeight,
			contentWidth: existing.contentWidth,
			theme: existing.theme,
			fontFamily: existing.fontFamily ?? "sans",
			paragraphs: existing.paragraphs ?? defaults.paragraphs,
		};
		const serverVersions = Object.fromEntries(
			fields.map((field) => [
				field,
				// Nobody has set the newest one in a row from before it existed.
				existing[versionKeys[field]] ??
					(field === "paragraphs" ? 0 : existing.updatedAt),
			]),
		) as SettingsVersions;
		const accepted = Object.fromEntries(
			fields.map((field) => [field, false]),
		) as SettingsAccepted;
		const patch: Record<string, unknown> = {};
		const fieldDeviceIds: Partial<Record<SettingField, string>> = {
			...existing.fieldDeviceIds,
		};
		let deviceIdsChanged = false;
		const fieldEdits = { ...existing.fieldEdits };

		const apply = <K extends SettingField>(
			field: K,
			value: SettingsValues[K] | undefined,
		) => {
			if (value === undefined) {
				return;
			}
			const currentVersion = serverVersions[field];
			const versions = {
				baseServerTime: args.baseVersions?.[field],
				currentServerTime: currentVersion,
				currentWriterDeviceId: existing.fieldDeviceIds?.[field],
				requestDeviceId: deviceId,
				currentEdit: existing.fieldEdits?.[field],
				edit: args.edits?.[field],
			};
			if (isRepeat(versions) || rejectsStaleBase(versions)) {
				return;
			}
			const normalized = normalize[field](value as never) as SettingsValues[K];
			const nextVersion = nextServerVersion(currentVersion);
			settings[field] = normalized;
			serverVersions[field] = nextVersion;
			accepted[field] = true;
			patch[field] = normalized;
			patch[versionKeys[field]] = nextVersion;
			fieldEdits[field] = args.edits?.[field];
			if (deviceId !== undefined && fieldDeviceIds[field] !== deviceId) {
				fieldDeviceIds[field] = deviceId;
				deviceIdsChanged = true;
			}
		};

		for (const field of fields) {
			apply(field, args[field] as never);
		}
		if (Object.keys(patch).length > 0) {
			patch.updatedAt = Math.max(...Object.values(serverVersions));
			patch.fieldEdits = fieldEdits;
			if (deviceIdsChanged) {
				patch.fieldDeviceIds = fieldDeviceIds;
			}
			await ctx.db.patch(existing._id, patch);
		}
		return { accepted, serverVersions, settings };
	},
});
