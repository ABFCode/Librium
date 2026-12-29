import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { useLiveQuery } from "dexie-react-hooks";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../convex/_generated/api";
import {
	activeLocalUserId,
	db,
	type LocalReaderSettings,
	type ReaderSettingField,
} from "../lib/db";
import { sendLook } from "../lib/sendWaiting";
import { useSyncPushQueue } from "./useSyncPushQueue";
import { useSyncWakeSignal } from "./useSyncWakeSignal";

const STORAGE_KEY = "librium_theme";
const SETTINGS_KEY = "reader" as const;

type UserSettingsState = {
	fontScale: number;
	lineHeight: number;
	contentWidth: number;
	theme: string;
	fontFamily: string;
	paragraphs: string;
};

const fields: ReaderSettingField[] = [
	"fontScale",
	"lineHeight",
	"contentWidth",
	"theme",
	"fontFamily",
	"paragraphs",
];

const defaults: UserSettingsState = {
	fontScale: 0,
	lineHeight: 1.7,
	contentWidth: 720,
	theme: "night",
	fontFamily: "serif",
	paragraphs: "spaced",
};

const zeroVersions = (): Record<ReaderSettingField, number> => ({
	fontScale: 0,
	lineHeight: 0,
	contentWidth: 0,
	theme: 0,
	fontFamily: 0,
	paragraphs: 0,
});

const valuesOf = (row: LocalReaderSettings): UserSettingsState => ({
	fontScale: row.fontScale,
	lineHeight: row.lineHeight,
	contentWidth: row.contentWidth,
	theme: row.theme,
	fontFamily: row.fontFamily,
	paragraphs: row.paragraphs ?? defaults.paragraphs,
});

// The look the reader had last. The real settings come from a database, a moment
// too late for the first frame, and the text would jump to its size.
const LOOK_KEY = "librium:reader-look";
export const lastLook = (): Partial<UserSettingsState> => {
	try {
		const saved: unknown = JSON.parse(localStorage.getItem(LOOK_KEY) ?? "{}");
		// Someone else's, if two share this device, would become this one's own.
		// From before that was written down it is most likely this one's.
		const { user } = (saved ?? {}) as { user?: unknown };
		if (user !== undefined && user !== activeLocalUserId()) {
			return {};
		}
		return Object.fromEntries(
			Object.entries(saved ?? {}).filter(
				([key, value]) =>
					key in defaults &&
					typeof value === typeof defaults[key as keyof UserSettingsState],
			),
		);
	} catch {
		return {};
	}
};

export const useUserSettings = (options?: { pauseSync?: boolean }) => {
	const syncDb = db;
	const { isAuthenticated } = useConvexAuth();
	const canQuery = isAuthenticated;
	const hasActiveAccount = activeLocalUserId() !== null;
	const settings = useQuery(api.userSettings.getByUser, canQuery ? {} : "skip");
	const saveSettings = useMutation(api.userSettings.upsert);
	const {
		signal: syncWakeSignal,
		retry: retrySync,
		settled: settleSync,
	} = useSyncWakeSignal();
	// `undefined` is reserved for liveQuery's loading state; `null` means this
	// device genuinely has no durable settings row yet and must be seeded.
	const local = useLiveQuery(
		async () => (await syncDb.settings.get(SETTINGS_KEY)) ?? null,
		[],
	);
	const initial = useMemo(() => ({ ...defaults, ...lastLook() }), []);
	const [state, setState] = useState<UserSettingsState>(initial);
	useEffect(() => {
		try {
			const user = activeLocalUserId();
			localStorage.setItem(LOOK_KEY, JSON.stringify({ ...state, user }));
		} catch {
			// Storage unavailable: the reader starts with the usual look.
		}
	}, [state]);
	const stateRef = useRef(state);
	// Serialized push queue; wedged passes are abandoned and re-tried via the
	// wake. Rejection ambiguity is resolved server-side (same-device
	// stale-base acceptance), so responses always adopt the server's state.
	const pushQueue = useSyncPushQueue(retrySync);

	const remoteVersions = useMemo(() => {
		if (!settings) {
			return zeroVersions();
		}
		return {
			fontScale: settings.fontScaleUpdatedAt ?? settings.updatedAt,
			lineHeight: settings.lineHeightUpdatedAt ?? settings.updatedAt,
			contentWidth: settings.contentWidthUpdatedAt ?? settings.updatedAt,
			theme: settings.themeUpdatedAt ?? settings.updatedAt,
			fontFamily: settings.fontFamilyUpdatedAt ?? settings.updatedAt,
			paragraphs: settings.paragraphsUpdatedAt ?? 0,
		};
	}, [settings]);

	// Seed or field-wise merge the server snapshot into the durable local row.
	useEffect(() => {
		if (
			!canQuery ||
			options?.pauseSync ||
			settings === undefined ||
			local === undefined
		) {
			return;
		}
		void syncDb.transaction("rw", syncDb.settings, async () => {
			const live = await syncDb.settings.get(SETTINGS_KEY);
			if (!live) {
				const values: UserSettingsState = settings
					? {
							fontScale: settings.fontScale,
							lineHeight: settings.lineHeight,
							contentWidth: settings.contentWidth,
							theme: settings.theme,
							fontFamily: settings.fontFamily ?? "sans",
							paragraphs: settings.paragraphs ?? defaults.paragraphs,
						}
					: stateRef.current;
				await syncDb.settings.put({
					key: SETTINGS_KEY,
					...values,
					dirtyFields: [],
					syncedServerTimes: settings ? remoteVersions : zeroVersions(),
				});
				return;
			}
			if (!settings) {
				return;
			}
			const dirty = new Set(live.dirtyFields);
			const remoteValues: UserSettingsState = {
				fontScale: settings.fontScale,
				lineHeight: settings.lineHeight,
				contentWidth: settings.contentWidth,
				theme: settings.theme,
				fontFamily: settings.fontFamily ?? "sans",
				paragraphs: settings.paragraphs ?? defaults.paragraphs,
			};
			let changed = false;
			for (const field of fields) {
				if (
					!dirty.has(field) &&
					remoteVersions[field] > (live.syncedServerTimes[field] ?? 0)
				) {
					live[field] = remoteValues[field] as never;
					live.syncedServerTimes[field] = remoteVersions[field];
					changed = true;
				}
			}
			if (changed) {
				await syncDb.settings.put(live);
			}
		});
	}, [canQuery, settings, local, remoteVersions, options?.pauseSync]);

	useEffect(() => {
		if (!local) {
			return;
		}
		const next = valuesOf(local);
		stateRef.current = next;
		setState(next);
	}, [local]);

	useEffect(() => {
		if (typeof document !== "undefined") {
			document.body.dataset.theme = state.theme;
		}
		if (typeof window !== "undefined") {
			localStorage.setItem(STORAGE_KEY, state.theme);
		}
	}, [state.theme]);

	// Push only dirty fields. Accepted fields rebase a newer in-flight local
	// edit; rejected unchanged fields adopt the server response immediately.
	useEffect(() => {
		void syncWakeSignal; // reconnect/backoff trigger; durable row is re-read below
		if (
			!canQuery ||
			options?.pauseSync ||
			!local ||
			local.dirtyFields.length === 0
		) {
			return;
		}
		const timeout = window.setTimeout(() => {
			const pushPass = async () => {
				try {
					if (await sendLook(syncDb, saveSettings)) {
						settleSync();
					}
				} catch (err) {
					retrySync(err);
				}
			};
			pushQueue.schedule(pushPass);
		}, 250);
		return () => window.clearTimeout(timeout);
	}, [
		canQuery,
		local,
		saveSettings,
		options?.pauseSync,
		syncWakeSignal,
		retrySync,
		settleSync,
		pushQueue,
	]);

	const setField = useCallback(
		<K extends ReaderSettingField>(
			field: K,
			value:
				| UserSettingsState[K]
				| ((previous: UserSettingsState[K]) => UserSettingsState[K]),
		) => {
			const previous = stateRef.current;
			const nextValue =
				typeof value === "function"
					? (value as (current: UserSettingsState[K]) => UserSettingsState[K])(
							previous[field],
						)
					: value;
			const next = { ...previous, [field]: nextValue };
			stateRef.current = next;
			setState(next);
			if (!canQuery && !hasActiveAccount) {
				return;
			}
			void syncDb.transaction("rw", syncDb.settings, async () => {
				const existing = await syncDb.settings.get(SETTINGS_KEY);
				const base: LocalReaderSettings = existing ?? {
					key: SETTINGS_KEY,
					...previous,
					dirtyFields: [],
					syncedServerTimes: settings ? remoteVersions : zeroVersions(),
				};
				base[field] = nextValue as never;
				base.dirtyFields = Array.from(new Set([...base.dirtyFields, field]));
				base.fieldEditedAt = {
					...base.fieldEditedAt,
					[field]: Math.max(Date.now(), (base.fieldEditedAt?.[field] ?? 0) + 1),
				};
				await syncDb.settings.put(base);
			});
		},
		[canQuery, hasActiveAccount, settings, remoteVersions],
	);

	return {
		...state,
		setFontScale: (value: number | ((prev: number) => number)) =>
			setField("fontScale", value),
		setLineHeight: (value: number) => setField("lineHeight", value),
		setContentWidth: (value: number) => setField("contentWidth", value),
		setTheme: (value: string) => setField("theme", value),
		setFontFamily: (value: string) => setField("fontFamily", value),
		setParagraphs: (value: string) => setField("paragraphs", value),
	};
};
