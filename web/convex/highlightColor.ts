import { type Infer, v } from "convex/values";

export const highlightColor = v.union(
	v.literal("amber"),
	v.literal("moss"),
	v.literal("sky"),
	v.literal("rose"),
);
export type HighlightColor = Infer<typeof highlightColor>;
