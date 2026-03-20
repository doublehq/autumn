import { defineTool } from "@pillar-ai/server";
import { z } from "zod/v4";
import { getCheckData } from "@/internal/api/check/checkUtils/getCheckData.js";
import { getV2CheckResponse } from "@/internal/api/check/checkUtils/getV2CheckResponse.js";
import { getPillarAutumnContext } from "../pillarContext.js";

const checkFeatureAccess = defineTool({
	name: "check_feature_access",
	description:
		"Check if a customer currently has access to a specific feature (i.e., can they use one more unit right now?). Returns allowed=true only if the customer has at least 1 unit of remaining balance. Use get_customer_usage instead if you just want to see current usage numbers without checking access.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	input: z.object({
		customer_id: z.string().describe("The customer's ID"),
		feature_id: z.string().describe("The feature ID to check"),
	}),
	inputSchema: {
		type: "object",
		properties: {
			customer_id: { type: "string", description: "The customer's ID" },
			feature_id: { type: "string", description: "The feature ID to check" },
		},
		required: ["customer_id", "feature_id"],
	},
	outputSchema: {
		type: "object",
		properties: {
			allowed: { type: "boolean" },
			customer_id: { type: "string" },
			entity_id: { type: "string" },
			required_balance: { type: "number" },
			balance: { type: "object" },
			flag: { type: "object" },
		},
		required: ["allowed", "customer_id"],
	},
	execute: async ({ customer_id, feature_id }) => {
		const ctx = getPillarAutumnContext();
		const checkData = await getCheckData({
			ctx,
			body: { customer_id, feature_id },
			requiredBalance: 1,
		});

		const response = await getV2CheckResponse({
			checkData,
			requiredBalance: 1,
		});

		return response;
	},
});

const getCustomerUsage = defineTool({
	name: "get_customer_usage",
	description: "Get a customer's current usage and balance numbers for a specific feature without checking access. Always returns allowed=true regardless of remaining balance. Use check_feature_access instead if you need to know whether the customer can actually use the feature.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	input: z.object({
		customer_id: z.string().describe("The customer's ID"),
		feature_id: z.string().describe("The feature ID to check usage for"),
	}),
	inputSchema: {
		type: "object",
		properties: {
			customer_id: { type: "string", description: "The customer's ID" },
			feature_id: {
				type: "string",
				description: "The feature ID to check usage for",
			},
		},
		required: ["customer_id", "feature_id"],
	},
	outputSchema: {
		type: "object",
		properties: {
			allowed: { type: "boolean" },
			customer_id: { type: "string" },
			entity_id: { type: "string" },
			required_balance: { type: "number" },
			balance: { type: "object" },
			flag: { type: "object" },
		},
		required: ["allowed", "customer_id"],
	},
	execute: async ({ customer_id, feature_id }) => {
		const ctx = getPillarAutumnContext();
		const checkData = await getCheckData({
			ctx,
			body: { customer_id, feature_id },
			requiredBalance: 0,
		});

		const response = await getV2CheckResponse({
			checkData,
			requiredBalance: 0,
		});

		return response;
	},
});

export const checkTools = [checkFeatureAccess, getCustomerUsage];
