import { defineTool } from "@pillar-ai/server";
import { z } from "zod/v4";
import { isTinybirdConfigured } from "@/external/tinybird/initTinybird.js";
import { eventActions } from "@/internal/analytics/actions/eventActions.js";
import { runTrackV2 } from "@/internal/balances/track/runTrackV2.js";
import {
	getTrackEventNameDeductions,
	getTrackFeatureDeductions,
} from "@/internal/balances/track/utils/getFeatureDeductions.js";
import { CusService } from "@/internal/customers/CusService.js";
import { getPillarAutumnContext } from "../pillarContext.js";

const listEventNames = defineTool({
	name: "list_event_names",
	description:
		"List all tracked event/feature names in the organization, sorted by popularity. Use this to discover what usage events are being recorded.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	input: z.object({
		limit: z
			.number()
			.optional()
			.describe("Max number of event names to return (default: all)"),
	}),
	inputSchema: {
		type: "object",
		properties: {
			limit: {
				type: "number",
				description: "Max number of event names to return (default: all)",
			},
		},
	},
	outputSchema: {
		type: "object",
		properties: {
			event_names: {
				type: "array",
				items: {
					type: "object",
					properties: {
						event_name: { type: "string" },
						event_count: { type: "number" },
					},
				},
			},
		},
		required: ["event_names"],
	},
	execute: async ({ limit }) => {
		if (!isTinybirdConfigured())
			return {
				event_names: [],
				error: "Analytics not configured (Tinybird not available)",
			};
		const ctx = getPillarAutumnContext();
		const eventNames = await eventActions.listEventNames({ ctx, limit });
		return { event_names: eventNames };
	},
});

const listRecentEvents = defineTool({
	name: "list_recent_events",
	description:
		"List recent usage events, optionally filtered by customer and/or feature. Returns individual event records with timestamps and values.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	input: z.object({
		customer_id: z
			.string()
			.optional()
			.describe("Filter events to a specific customer"),
		feature_ids: z
			.array(z.string())
			.optional()
			.describe("Filter to specific feature/event names"),
		limit: z
			.number()
			.optional()
			.describe("Number of events to return (default: 20, max: 100)"),
	}),
	inputSchema: {
		type: "object",
		properties: {
			customer_id: {
				type: "string",
				description: "Filter events to a specific customer",
			},
			feature_ids: {
				type: "array",
				items: { type: "string" },
				description: "Filter to specific feature/event names",
			},
			limit: {
				type: "number",
				description: "Number of events to return (default: 20, max: 100)",
			},
		},
	},
	outputSchema: {
		type: "object",
		properties: {
			events: {
				type: "array",
				items: {
					type: "object",
					properties: {
						id: { type: "string" },
						timestamp: { type: "number" },
						feature_id: { type: "string" },
						customer_id: { type: "string" },
						value: { type: "number" },
					},
				},
			},
			total: { type: "number" },
			has_more: { type: "boolean" },
		},
		required: ["events", "total", "has_more"],
	},
	execute: async ({ customer_id, feature_ids, limit }) => {
		if (!isTinybirdConfigured())
			return {
				events: [],
				total: 0,
				has_more: false,
				error: "Analytics not configured (Tinybird not available)",
			};
		const ctx = getPillarAutumnContext();
		const effectiveLimit = Math.min(limit ?? 20, 100);

		const result = await eventActions.listEvents({
			ctx,
			params: {
				customer_id,
				feature_ids,
				offset: 0,
				limit: effectiveLimit,
			},
		});

		return {
			events: result.list,
			total: result.total,
			has_more: result.has_more,
		};
	},
});

const aggregateUsage = defineTool({
	name: "aggregate_usage",
	description:
		"Get aggregated usage data over time for one or more features. Returns a time series of usage counts/values plus totals. Useful for understanding usage trends, billing cycle consumption, and identifying heavy users.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	input: z.object({
		customer_id: z.string().describe("The customer ID to aggregate usage for"),
		feature_ids: z
			.array(z.string())
			.describe("Feature/event names to aggregate"),
		range: z
			.string()
			.optional()
			.describe(
				"Time range: '24h', '7d', '30d', '90d', or '1bc' for current billing cycle (default: '30d')",
			),
		bin_size: z
			.string()
			.optional()
			.describe("Bucket size: 'hour', 'day', or 'month' (default: 'day')"),
	}),
	inputSchema: {
		type: "object",
		properties: {
			customer_id: {
				type: "string",
				description: "The customer ID to aggregate usage for",
			},
			feature_ids: {
				type: "array",
				items: { type: "string" },
				description: "Feature/event names to aggregate",
			},
			range: {
				type: "string",
				description:
					"Time range: '24h', '7d', '30d', '90d', or '1bc' for current billing cycle (default: '30d')",
			},
			bin_size: {
				type: "string",
				description: "Bucket size: 'hour', 'day', or 'month' (default: 'day')",
			},
		},
		required: ["customer_id", "feature_ids"],
	},
	outputSchema: {
		type: "object",
		properties: {
			timeseries: {
				type: "array",
				items: { type: "object" },
				description: "Time-bucketed usage data with period and values",
			},
			totals: {
				type: "object",
				description: "Total count and sum per feature over the entire range",
			},
		},
		required: ["timeseries", "totals"],
	},
	execute: async ({ customer_id, feature_ids, range, bin_size }) => {
		if (!isTinybirdConfigured())
			return {
				timeseries: [],
				totals: {},
				error: "Analytics not configured (Tinybird not available)",
			};
		const ctx = getPillarAutumnContext();

		const customer = await CusService.getFull({
			ctx,
			idOrInternalId: customer_id,
			withSubs: true,
		});

		const effectiveRange = (range ?? "30d") as
			| "24h"
			| "7d"
			| "30d"
			| "90d"
			| "1bc"
			| "3bc"
			| "last_cycle";
		const effectiveBinSize = (bin_size ?? "day") as "hour" | "day" | "month";

		const [eventsResult, totals] = await Promise.all([
			eventActions.aggregate({
				ctx,
				params: {
					aggregateAll: false,
					interval: effectiveRange,
					event_names: feature_ids,
					customer_id,
					no_count: true,
					customer: customer ?? undefined,
					bin_size: effectiveBinSize,
				},
			}),
			eventActions.getCountAndSum({
				ctx,
				params: {
					aggregateAll: false,
					interval: effectiveRange,
					event_names: feature_ids,
					customer_id,
					customer: customer ?? undefined,
					bin_size: effectiveBinSize,
				},
			}),
		]);

		return {
			timeseries: eventsResult.formatted.data,
			totals,
		};
	},
});

const trackUsage = defineTool({
	name: "track_usage",
	description:
		"Record a usage event for a customer. Decrements the customer's balance for the specified feature. Exactly one of feature_id or event_name must be provided — use feature_id when you know the exact feature, or event_name when the event maps to features via event_names configuration.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	guidance:
		"Use feature_id when you know the exact feature. Use event_name when the event maps to one or more features via event_names configuration. Only one of feature_id or event_name should be provided.",
	input: z.object({
		customer_id: z.string().describe("The customer's ID"),
		feature_id: z
			.string()
			.optional()
			.describe("The feature ID to track usage for"),
		event_name: z
			.string()
			.optional()
			.describe("The event name to track (alternative to feature_id)"),
		value: z.number().optional().describe("Usage value to record (default: 1)"),
	}),
	inputSchema: {
		type: "object",
		properties: {
			customer_id: { type: "string", description: "The customer's ID" },
			feature_id: {
				type: "string",
				description: "The feature ID to track usage for",
			},
			event_name: {
				type: "string",
				description: "The event name to track (alternative to feature_id)",
			},
			value: {
				type: "number",
				description: "Usage value to record (default: 1)",
			},
		},
		required: ["customer_id"],
	},
	outputSchema: {
		type: "object",
		properties: {
			customer_id: { type: "string" },
			event_name: { type: "string" },
			value: { type: "number" },
			balance: { type: "object" },
		},
		required: ["customer_id"],
	},
	execute: async ({ customer_id, feature_id, event_name, value }) => {
		const ctx = getPillarAutumnContext();

		const featureDeductions = feature_id
			? getTrackFeatureDeductions({
					ctx,
					featureId: feature_id,
					value,
				})
			: getTrackEventNameDeductions({
					ctx,
					eventName: event_name!,
					value,
				});

		const body = {
			customer_id,
			feature_id,
			event_name,
			value,
		};

		const result = await runTrackV2({
			ctx,
			body: body as any,
			featureDeductions,
		});

		const trackedName = feature_id || event_name || "usage";

		return {
			summary: `Tracked ${value ?? 1} ${trackedName} for ${customer_id}.`,
			data: result,
		};
	},
});

export const eventTools = [
	listEventNames,
	listRecentEvents,
	aggregateUsage,
	trackUsage,
];
