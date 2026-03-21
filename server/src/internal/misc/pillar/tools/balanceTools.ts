import { defineTool } from "@pillar-ai/server";
import { z } from "zod/v4";
import { CusService } from "@/internal/customers/CusService.js";
import { getPillarAutumnContext } from "../pillarContext.js";

const getCustomerBalances = defineTool({
	name: "get_customer_balances",
	description:
		"Get all feature balances and flags for a customer. Shows current usage, included amounts, remaining balance, and boolean feature flags across all their subscribed products.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	input: z.object({
		customer_id: z.string().describe("The customer's ID"),
	}),
	inputSchema: {
		type: "object",
		properties: {
			customer_id: { type: "string", description: "The customer's ID" },
		},
		required: ["customer_id"],
	},
	outputSchema: {
		type: "object",
		properties: {
			customer_id: { type: "string" },
			balances: {
				type: "object",
				description:
					"Map of feature_id to balance info (usage, included_usage, balance)",
			},
			flags: {
				type: "object",
				description: "Map of feature_id to boolean access flag",
			},
		},
		required: ["customer_id", "balances", "flags"],
	},
	execute: async ({ customer_id }) => {
		const ctx = getPillarAutumnContext();

		const customer = await CusService.getFull({
			ctx,
			idOrInternalId: customer_id,
			withEntities: true,
			withSubs: true,
			allowNotFound: true,
		});

		if (!customer) return { customer_id, balances: {}, flags: {} };

		const { getApiBalances } = await import(
			"@autumn/shared/api/customers/cusFeatures/utils/getApiBalances"
		);

		const { balances, flags } = await getApiBalances({
			ctx,
			fullCus: customer,
		});

		return { customer_id, balances, flags };
	},
});

export const balanceTools = [getCustomerBalances];
