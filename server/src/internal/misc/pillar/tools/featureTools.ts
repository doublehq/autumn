import { apiFeatureToDbFeature } from "@autumn/shared";
import { defineTool } from "@pillar-ai/server";
import { z } from "zod/v4";
import { FeatureService } from "@/internal/features/FeatureService.js";
import { createFeature } from "@/internal/features/featureActions/createFeature.js";
import { updateFeature } from "@/internal/features/featureActions/updateFeature.js";
import { getPillarAutumnContext } from "../pillarContext.js";

const listFeatures = defineTool({
	name: "list_features",
	description:
		"List all features in the organization. Features define what customers can access or consume (e.g., API calls, seats, storage).",
	toolType: "server_side",
	channelCompatibility: ["*"],
	inputSchema: {
		type: "object",
		properties: {},
	},
	outputSchema: {
		type: "object",
		properties: {
			features: {
				type: "array",
				items: {
					type: "object",
					properties: {
						id: { type: "string" },
						name: { type: "string" },
						type: { type: "string" },
					},
				},
			},
		},
		required: ["features"],
	},
	execute: async () => {
		const ctx = getPillarAutumnContext();
		const features = await FeatureService.list({
			db: ctx.db,
			orgId: ctx.org.id,
			env: ctx.env,
		});

		return {
			features: features.map((f) => ({
				id: f.id,
				name: f.name,
				type: f.type,
			})),
		};
	},
});

const getFeature = defineTool({
	name: "get_feature",
	description: "Get details for a specific feature by its ID.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	input: z.object({
		feature_id: z.string().describe("The feature ID to look up"),
	}),
	inputSchema: {
		type: "object",
		properties: {
			feature_id: { type: "string", description: "The feature ID to look up" },
		},
		required: ["feature_id"],
	},
	outputSchema: {
		type: "object",
		properties: {
			found: { type: "boolean" },
			feature: { type: "object" },
		},
		required: ["found"],
	},
	execute: async ({ feature_id }) => {
		const ctx = getPillarAutumnContext();
		const feature = await FeatureService.get({
			db: ctx.db,
			id: feature_id,
			orgId: ctx.org.id,
			env: ctx.env,
		});

		if (!feature) return { found: false };

		return {
			found: true,
			feature: {
				id: feature.id,
				name: feature.name,
				type: feature.type,
				config: feature.config,
			},
		};
	},
});

const createFeatureTool = defineTool({
	name: "create_feature",
	description:
		"Create a new feature. Features define what customers can access or consume. Feature IDs are unique — always use list_features or get_feature first to check whether a feature with the same ID already exists before creating one.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	guidance:
		"Do NOT ask for text confirmation — call the tool directly and it will present a confirmation card.",
	input: z.object({
		id: z
			.string()
			.describe(
				"Unique ID for the feature (lowercase, underscores, no spaces)",
			),
		name: z.string().describe("Display name for the feature"),
		type: z
			.enum(["boolean", "single_use", "continuous_use", "credit_system"])
			.describe(
				"Type: boolean for on/off flags, single_use for consumables, continuous_use for allocated resources, credit_system for credit pools",
			),
	}),
	inputSchema: {
		type: "object",
		properties: {
			id: {
				type: "string",
				description:
					"Unique ID for the feature (lowercase, underscores, no spaces)",
			},
			name: { type: "string", description: "Display name for the feature" },
			type: {
				type: "string",
				enum: ["boolean", "single_use", "continuous_use", "credit_system"],
				description: "Feature type",
			},
		},
		required: ["id", "name", "type"],
	},
	outputSchema: {
		type: "object",
		properties: {
			confirmation_required: { type: "boolean" },
			title: { type: "string" },
			message: { type: "string" },
			details: { type: "object" },
			confirm_payload: { type: "object" },
			feature_id: { type: "string" },
			created: { type: "boolean" },
		},
	},
	execute: async (input, pillarContext) => {
		if (!pillarContext.confirmed) {
			return {
				confirmation_required: true,
				title: `Create feature: ${input.name}`,
				message: `Create feature "${input.name}" (${input.id})`,
				details: {
					ID: input.id,
					Name: input.name,
					Type: input.type,
				},
				confirm_payload: input,
			};
		}

		const ctx = getPillarAutumnContext();

		const dbFeature = apiFeatureToDbFeature({
			apiFeature: input as any,
		});

		await createFeature({
			ctx,
			data: {
				id: dbFeature.id,
				name: dbFeature.name,
				type: dbFeature.type,
				config: dbFeature.config,
				event_names: dbFeature.event_names,
			},
		});

		return {
			summary: `Created feature "${input.name}" (${input.id}).`,
			data: { feature_id: input.id, created: true },
		};
	},
});

const updateFeatureTool = defineTool({
	name: "update_feature",
	description: "Update an existing feature's name or configuration.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	guidance:
		"Do NOT ask for text confirmation — call the tool directly and it will present a confirmation card.",
	input: z.object({
		feature_id: z.string().describe("The feature ID to update"),
		name: z.string().optional().describe("New display name"),
	}),
	inputSchema: {
		type: "object",
		properties: {
			feature_id: { type: "string", description: "The feature ID to update" },
			name: { type: "string", description: "New display name" },
		},
		required: ["feature_id"],
	},
	outputSchema: {
		type: "object",
		properties: {
			confirmation_required: { type: "boolean" },
			title: { type: "string" },
			message: { type: "string" },
			details: { type: "object" },
			confirm_payload: { type: "object" },
			feature_id: { type: "string" },
			updated: { type: "boolean" },
		},
	},
	execute: async (input, pillarContext) => {
		if (!pillarContext.confirmed) {
			const details: Record<string, string> = {
				"Feature ID": input.feature_id,
			};
			if (input.name) details["New name"] = input.name;

			return {
				confirmation_required: true,
				title: `Update feature: ${input.feature_id}`,
				message: `Update feature ${input.feature_id}`,
				details,
				confirm_payload: input,
			};
		}

		const ctx = getPillarAutumnContext();

		await updateFeature({
			ctx,
			featureId: input.feature_id,
			updates: {
				name: input.name,
			} as any,
		});

		return {
			summary: `Updated feature ${input.feature_id}.`,
			data: { feature_id: input.feature_id, updated: true },
		};
	},
});

const deleteFeatureTool = defineTool({
	name: "delete_feature",
	description:
		"Delete a feature. Will fail if the feature is used by any plans.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	guidance:
		"This is a destructive action. Do NOT ask for text confirmation — call the tool directly and it will present a confirmation card.",
	input: z.object({
		feature_id: z.string().describe("The feature ID to delete"),
	}),
	inputSchema: {
		type: "object",
		properties: {
			feature_id: { type: "string", description: "The feature ID to delete" },
		},
		required: ["feature_id"],
	},
	outputSchema: {
		type: "object",
		properties: {
			confirmation_required: { type: "boolean" },
			title: { type: "string" },
			message: { type: "string" },
			details: { type: "object" },
			confirm_payload: { type: "object" },
			feature_id: { type: "string" },
			deleted: { type: "boolean" },
		},
	},
	execute: async (input, pillarContext) => {
		if (!pillarContext.confirmed) {
			return {
				confirmation_required: true,
				title: `Delete feature: ${input.feature_id}`,
				message: `Permanently delete feature ${input.feature_id}`,
				details: {
					"Feature ID": input.feature_id,
				},
				confirm_payload: input,
			};
		}

		const ctx = getPillarAutumnContext();

		await FeatureService.delete({
			db: ctx.db,
			featureId: input.feature_id,
			orgId: ctx.org.id,
			env: ctx.env,
		});

		return {
			summary: `Deleted feature ${input.feature_id}.`,
			data: { feature_id: input.feature_id, deleted: true },
		};
	},
});

export const featureTools = [
	listFeatures,
	getFeature,
	createFeatureTool,
	updateFeatureTool,
	deleteFeatureTool,
];
