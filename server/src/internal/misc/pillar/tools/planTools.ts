import {
	apiFeatureToDbFeature,
	type CreateProductV2Params,
} from "@autumn/shared";
import { defineTool } from "@pillar-ai/server";
import { z } from "zod/v4";
import { FeatureService } from "@/internal/features/FeatureService.js";
import { createFeature } from "@/internal/features/featureActions/createFeature.js";
import {
	OrganisationConfigurationSchema,
	type PricingConfig,
} from "@/internal/misc/pricingAgent/pricingAgentSchemas.js";
import { createProduct } from "@/internal/product/actions/createProduct.js";
import { deleteProduct } from "@/internal/product/actions/deleteProduct.js";
import { updateProduct } from "@/internal/product/actions/updateProduct.js";
import { ProductService } from "@/internal/products/ProductService.js";
import { invalidateProductsCache } from "@/internal/products/productCacheUtils.js";
import { getPillarAutumnContext } from "../pillarContext.js";
import {
	formatCreatePlanDetails,
	formatCreatePlanMessage,
} from "../pillarFormatUtils.js";

const listPlans = defineTool({
	name: "list_plans",
	description: "List all available plans/products in the organization.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	inputSchema: {
		type: "object",
		properties: {},
	},
	outputSchema: {
		type: "object",
		properties: {
			plans: {
				type: "array",
				items: {
					type: "object",
					properties: {
						id: { type: "string" },
						name: { type: "string" },
						is_add_on: { type: "boolean" },
						is_default: { type: "boolean" },
						group: { type: "string" },
						version: { type: "number" },
						items: {
							type: "array",
							items: {
								type: "object",
								properties: {
									feature_id: { type: "string" },
									amount: { type: "number" },
									interval: { type: "string" },
									usage_model: { type: "string" },
								},
							},
						},
					},
				},
			},
		},
		required: ["plans"],
	},
	execute: async () => {
		const ctx = getPillarAutumnContext();
		const products = await ProductService.listFull({
			db: ctx.db,
			orgId: ctx.org.id,
			env: ctx.env,
			archived: false,
		});

		return {
			plans: products.map((p) => ({
				id: p.id,
				name: p.name,
				is_add_on: p.is_add_on,
				is_default: p.is_default,
				group: p.group,
				version: p.version,
				items: p.prices.map((price) => ({
					feature_id:
						"feature_id" in price.config ? price.config.feature_id : null,
					amount: "amount" in price.config ? price.config.amount : null,
					interval: price.config.interval,
					usage_model: "bill_when" in price.config ? price.config.type : null,
				})),
			})),
		};
	},
});

const getPlan = defineTool({
	name: "get_plan",
	description: "Get details for a specific plan by its ID.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	input: z.object({
		plan_id: z.string().describe("The plan ID to look up"),
		version: z.number().optional().describe("Specific version to retrieve"),
	}),
	inputSchema: {
		type: "object",
		properties: {
			plan_id: { type: "string", description: "The plan ID to look up" },
			version: {
				type: "number",
				description: "Specific version to retrieve",
			},
		},
		required: ["plan_id"],
	},
	outputSchema: {
		type: "object",
		properties: {
			found: { type: "boolean" },
			plan: { type: "object" },
		},
		required: ["found"],
	},
	execute: async ({ plan_id, version }) => {
		const ctx = getPillarAutumnContext();
		const product = await ProductService.getFull({
			db: ctx.db,
			idOrInternalId: plan_id,
			orgId: ctx.org.id,
			env: ctx.env,
			version,
			allowNotFound: true,
		});

		if (!product) return { found: false };

		return {
			found: true,
			plan: {
				id: product.id,
				name: product.name,
				is_add_on: product.is_add_on,
				is_default: product.is_default,
				group: product.group,
				version: product.version,
				items: product.prices.map((price) => ({
					feature_id:
						"feature_id" in price.config ? price.config.feature_id : null,
					amount: "amount" in price.config ? price.config.amount : null,
					interval: price.config.interval,
					usage_model: "bill_when" in price.config ? price.config.type : null,
				})),
			},
		};
	},
});

const createPlan = defineTool({
	name: "create_plan",
	description:
		"Create a new plan/product with the given pricing configuration. Plan names are unique — always use list_plans or get_plan first to check whether a plan with the same name already exists before creating one.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	guidance:
		"Do NOT ask the user to confirm in text. Call this tool directly with the plan details — the tool itself will present a confirmation card to the user.",
	input: OrganisationConfigurationSchema,
	inputSchema: {
		type: "object",
		properties: {
			features: {
				type: "array",
				description: "Features used by the products",
				items: {
					type: "object",
					properties: {
						id: {
							type: "string",
							description:
								"Unique ID for the feature (lowercase, underscores, no spaces)",
						},
						name: {
							type: "string",
							description: "Display name for the feature",
						},
						type: {
							type: "string",
							enum: [
								"static",
								"boolean",
								"single_use",
								"continuous_use",
								"credit_system",
							],
							description:
								"Type: single_use for consumables, continuous_use for allocated resources, boolean for on/off",
						},
						display: {
							type: "object",
							description:
								"REQUIRED for metered features (single_use, continuous_use, credit_system). Used for display like '100 messages' or '1 seat'.",
							properties: {
								singular: {
									type: "string",
									description:
										"Singular form of the unit (e.g., 'message', 'credit')",
								},
								plural: {
									type: "string",
									description:
										"Plural form of the unit (e.g., 'messages', 'credits')",
								},
							},
							required: ["singular", "plural"],
						},
						credit_schema: {
							type: "array",
							description:
								"Required for credit_system features. Maps metered features to credit costs.",
							items: {
								type: "object",
								properties: {
									metered_feature_id: { type: "string" },
									credit_cost: { type: "number" },
								},
								required: ["metered_feature_id", "credit_cost"],
							},
						},
					},
					required: ["id", "name", "type", "display"],
				},
			},
			products: {
				type: "array",
				description: "Plans/products to create",
				items: {
					type: "object",
					properties: {
						id: {
							type: "string",
							description: "Unique ID (lowercase, hyphens allowed)",
						},
						name: { type: "string", description: "Display name" },
						is_add_on: {
							type: "boolean",
							description:
								"Set to true if this product is an add-on or top-up (can be purchased together with other base plans)",
						},
						is_default: {
							type: "boolean",
							description:
								"Set to true ONLY if the items array is completely empty OR contains only items with price: null",
						},
						group: {
							type: "string",
							description:
								"A group to assign this plan to. Leave empty unless user is building pricing where a customer could subscribe to 2 or more types of plans at the same time.",
						},
						items: {
							type: "array",
							description: "Pricing items for this product",
							items: {
								type: "object",
								properties: {
									feature_id: {
										type: "string",
										description:
											"Feature ID this item relates to. Set to null for standalone flat-fee price items.",
									},
									feature_type: {
										type: "string",
										enum: ["continuous_use", "single_use"],
										description:
											"Required when feature_id is set. 'continuous_use' for allocated resources (seats, projects), 'single_use' for consumables (API calls, messages, credits)",
									},
									included_usage: {
										description:
											'Usage granted to the customer. Use "inf" (the string) for unlimited usage.',
										oneOf: [
											{ type: "number" },
											{ type: "string", enum: ["inf"] },
										],
									},
									interval: {
										type: "string",
										enum: [
											"minute",
											"hour",
											"day",
											"week",
											"month",
											"quarter",
											"semi_annual",
											"year",
										],
										description: "Reset/billing interval",
									},
									price: {
										type: "number",
										description:
											"Price amount. When feature_id is null, this is a standalone flat fee. When feature_id is set with usage_model, this is the per-unit price.",
									},
									tiers: {
										type: "array",
										description:
											"Tiered pricing structure. Use instead of price for volume-based pricing.",
										items: {
											type: "object",
											properties: {
												to: {
													description:
														"Upper limit of this tier (use 'inf' for unlimited)",
													oneOf: [
														{ type: "number" },
														{ type: "string", enum: ["inf"] },
													],
												},
												amount: {
													type: "number",
													description: "Price per unit for this tier",
												},
											},
											required: ["to", "amount"],
										},
									},
									usage_model: {
										type: "string",
										enum: ["prepaid", "pay_per_use"],
										description:
											"prepaid or pay_per_use. Required when pricing per unit of usage.",
									},
									billing_units: {
										type: "number",
										description: "Units per price (e.g., $1 per 30 credits)",
									},
								},
							},
						},
						free_trial: {
							type: "object",
							description: "Optional free trial configuration",
							properties: {
								length: { type: "number", description: "Length of free trial" },
								duration: {
									type: "string",
									enum: ["day", "month", "year"],
									description: "Unit: day, month, or year",
								},
								unique_fingerprint: { type: "boolean" },
								card_required: { type: "boolean" },
							},
							required: ["length", "duration"],
						},
					},
					required: ["id", "name"],
				},
			},
		},
		required: ["products"],
	},
	outputSchema: {
		type: "object",
		properties: {
			confirmation_required: { type: "boolean" },
			title: { type: "string" },
			message: { type: "string" },
			details: { type: "object" },
			confirm_payload: { type: "object" },
			plans_created: {
				type: "array",
				items: {
					type: "object",
					properties: {
						id: { type: "string" },
						name: { type: "string" },
						created: { type: "boolean" },
					},
				},
			},
		},
	},
	execute: async (rawConfig, pillarContext) => {
		const config = rawConfig as PricingConfig;
		if (!pillarContext.confirmed) {
			const planNames = config.products.map((p) => p.name).join(", ");
			return {
				confirmation_required: true,
				title: `Create plan: ${planNames}`,
				message: formatCreatePlanMessage({ config }),
				details: formatCreatePlanDetails({ config }),
				confirm_payload: config,
			};
		}

		const ctx = getPillarAutumnContext();

		for (const feature of config.features ?? []) {
			const existing = await FeatureService.get({
				db: ctx.db,
				id: feature.id,
				orgId: ctx.org.id,
				env: ctx.env,
			});
			if (existing) continue;

			const dbFeature = apiFeatureToDbFeature({
				apiFeature: feature as Parameters<
					typeof apiFeatureToDbFeature
				>[0]["apiFeature"],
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
		}

		const updatedFeatures = await FeatureService.list({
			db: ctx.db,
			orgId: ctx.org.id,
			env: ctx.env,
		});

		const enrichedCtx = { ...ctx, features: updatedFeatures };
		const results = [];

		for (const product of config.products) {
			const data = {
				...product,
				free_trial: product.free_trial ?? null,
			} as CreateProductV2Params;
			await createProduct({ ctx: enrichedCtx, data });
			results.push({ id: product.id, name: product.name, created: true });
		}

		await invalidateProductsCache({
			orgId: ctx.org.id,
			env: ctx.env,
		});

		return { plans_created: results };
	},
});

const updatePlan = defineTool({
	name: "update_plan",
	description:
		"Update an existing plan's name, add-on status, or other properties. Creates a new version if pricing items change.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	guidance:
		"Do NOT ask for text confirmation — call the tool directly and it will present a confirmation card.",
	input: z.object({
		plan_id: z.string().describe("The plan ID to update"),
		name: z.string().optional().describe("New display name"),
		is_add_on: z.boolean().optional().describe("Whether the plan is an add-on"),
		group: z.string().optional().describe("Plan group"),
		archived: z.boolean().optional().describe("Archive or unarchive the plan"),
	}),
	inputSchema: {
		type: "object",
		properties: {
			plan_id: { type: "string", description: "The plan ID to update" },
			name: { type: "string", description: "New display name" },
			is_add_on: {
				type: "boolean",
				description: "Whether the plan is an add-on",
			},
			group: { type: "string", description: "Plan group" },
			archived: {
				type: "boolean",
				description: "Archive or unarchive the plan",
			},
		},
		required: ["plan_id"],
	},
	outputSchema: {
		type: "object",
		properties: {
			confirmation_required: { type: "boolean" },
			title: { type: "string" },
			message: { type: "string" },
			details: { type: "object" },
			confirm_payload: { type: "object" },
			plan_id: { type: "string" },
			updated: { type: "boolean" },
		},
	},
	execute: async (input, pillarContext) => {
		if (!pillarContext.confirmed) {
			const details: Record<string, string> = {
				"Plan ID": input.plan_id,
			};
			if (input.name) details["New name"] = input.name;
			if (input.is_add_on !== undefined)
				details["Add-on"] = input.is_add_on ? "Yes" : "No";
			if (input.group) details.Group = input.group;
			if (input.archived !== undefined)
				details.Archived = input.archived ? "Yes" : "No";

			return {
				confirmation_required: true,
				title: `Update plan: ${input.plan_id}`,
				message: `Update plan ${input.plan_id}`,
				details,
				confirm_payload: input,
			};
		}

		const ctx = getPillarAutumnContext();

		const updates: Record<string, any> = {};
		if (input.name !== undefined) updates.name = input.name;
		if (input.is_add_on !== undefined) updates.is_add_on = input.is_add_on;
		if (input.group !== undefined) updates.group = input.group;
		if (input.archived !== undefined) updates.archived = input.archived;

		await updateProduct({
			ctx,
			productId: input.plan_id,
			query: {},
			updates,
		});

		await invalidateProductsCache({
			orgId: ctx.org.id,
			env: ctx.env,
		});

		return {
			plan_id: input.plan_id,
			updated: true,
		};
	},
});

const deletePlan = defineTool({
	name: "delete_plan",
	description:
		"Delete a plan. Will fail if any customers are currently subscribed to it.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	guidance:
		"This is a destructive action. Do NOT ask for text confirmation — call the tool directly and it will present a confirmation card.",
	input: z.object({
		plan_id: z.string().describe("The plan ID to delete"),
		all_versions: z
			.boolean()
			.optional()
			.describe("Delete all versions of the plan (default: current only)"),
	}),
	inputSchema: {
		type: "object",
		properties: {
			plan_id: { type: "string", description: "The plan ID to delete" },
			all_versions: {
				type: "boolean",
				description: "Delete all versions of the plan (default: current only)",
			},
		},
		required: ["plan_id"],
	},
	outputSchema: {
		type: "object",
		properties: {
			confirmation_required: { type: "boolean" },
			title: { type: "string" },
			message: { type: "string" },
			details: { type: "object" },
			confirm_payload: { type: "object" },
			plan_id: { type: "string" },
			deleted: { type: "boolean" },
		},
	},
	execute: async (input, pillarContext) => {
		if (!pillarContext.confirmed) {
			return {
				confirmation_required: true,
				title: `Delete plan: ${input.plan_id}`,
				message: `Permanently delete plan ${input.plan_id}${input.all_versions ? " (all versions)" : ""}`,
				details: {
					"Plan ID": input.plan_id,
					"All versions": input.all_versions ? "Yes" : "No",
				},
				confirm_payload: input,
			};
		}

		const ctx = getPillarAutumnContext();

		await deleteProduct({
			ctx,
			productId: input.plan_id,
			allVersions: input.all_versions,
		});

		await invalidateProductsCache({
			orgId: ctx.org.id,
			env: ctx.env,
		});

		return {
			plan_id: input.plan_id,
			deleted: true,
		};
	},
});

export const planTools = [
	listPlans,
	getPlan,
	createPlan,
	updatePlan,
	deletePlan,
];
