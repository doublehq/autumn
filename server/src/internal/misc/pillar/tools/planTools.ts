import {
	apiFeatureToDbFeature,
	type CreateProductV2Params,
	type UpdateProductV2Params,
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
	formatUpdatePlanDetails,
	formatUpdatePlanMessage,
	getPlanDashboardUrl,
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
			summary: { type: "string" },
			data: { type: "object" },
			actions: { type: "array", items: { type: "object" } },
		},
	},
	execute: async (rawConfig, pillarContext) => {
		const config = rawConfig as PricingConfig;

		if (!config.products?.length)
			throw new Error("products array is required — include at least one product to create.");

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
			const productData = {
				...product,
				free_trial: product.free_trial ?? null,
			} as CreateProductV2Params;
			await createProduct({ ctx: enrichedCtx, data: productData });
			results.push({
				id: product.id,
				name: product.name,
				created: true,
			});
		}

		await invalidateProductsCache({
			orgId: ctx.org.id,
			env: ctx.env,
		});

		const planNames = results.map((r) => r.name).join(", ");

		return {
			summary: `Created ${results.length === 1 ? "plan" : "plans"} ${planNames}.`,
			data: { plans_created: results },
			actions: results.map((r) => ({
				type: "open_url" as const,
				label: `View ${r.name}`,
				url: getPlanDashboardUrl({ productId: r.id, env: ctx.env }),
			})),
		};
	},
});

const updatePlan = defineTool({
	name: "update_plan",
	description:
		"Update an existing plan's metadata, pricing items, or free trial. Creates a new version if pricing items change and customers are subscribed. Always use get_plan first to see the current state.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	guidance:
		"Do NOT ask for text confirmation — call the tool directly and it will present a confirmation card. When updating items, pass the COMPLETE items array (it replaces all existing items). Use get_plan first to see the current plan.",
	input: z.object({
		plan_id: z.string().describe("The plan ID to update"),
		name: z.string().optional().describe("New display name"),
		is_add_on: z.boolean().optional().describe("Whether the plan is an add-on"),
		group: z.string().optional().describe("Plan group"),
		archived: z.boolean().optional().describe("Archive or unarchive the plan"),
		features: z
			.array(
				z.object({
					id: z.string(),
					name: z.string(),
					type: z.enum([
						"static",
						"boolean",
						"single_use",
						"continuous_use",
						"credit_system",
					]),
					display: z.object({
						singular: z.string(),
						plural: z.string(),
					}),
					credit_schema: z
						.array(
							z.object({
								metered_feature_id: z.string(),
								credit_cost: z.number(),
							}),
						)
						.nullish(),
				}),
			)
			.optional()
			.describe(
				"New features to create that are referenced by items. Only include features that don't already exist.",
			),
		items: z
			.array(
				z.object({
					feature_id: z.string().nullish(),
					feature_type: z.enum(["continuous_use", "single_use"]).nullish(),
					included_usage: z.number().or(z.literal("inf")).nullish(),
					interval: z
						.enum([
							"minute",
							"hour",
							"day",
							"week",
							"month",
							"quarter",
							"semi_annual",
							"year",
						])
						.nullish(),
					price: z.number().nullish(),
					tiers: z
						.array(
							z.object({
								to: z.number().or(z.literal("inf")),
								amount: z.number(),
							}),
						)
						.nullish(),
					usage_model: z.enum(["prepaid", "pay_per_use"]).nullish(),
					billing_units: z.number().nullish(),
				}),
			)
			.optional()
			.describe(
				"Complete replacement items array. Replaces ALL existing items on the plan.",
			),
		free_trial: z
			.object({
				length: z.number(),
				duration: z.enum(["day", "month", "year"]),
				unique_fingerprint: z.boolean().default(false),
				card_required: z.boolean().default(true),
			})
			.nullish()
			.describe("Free trial config. Set to null to remove an existing trial."),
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
			features: {
				type: "array",
				description:
					"New features to create that are referenced by items. Only include features that don't already exist.",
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
								"REQUIRED for metered features. Used for display like '100 messages' or '1 seat'.",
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
			items: {
				type: "array",
				description:
					"Complete replacement items array. Replaces ALL existing items on the plan.",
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
								"Required when feature_id is set. 'continuous_use' for allocated resources, 'single_use' for consumables",
						},
						included_usage: {
							description:
								'Usage granted to the customer. Use "inf" for unlimited.',
							oneOf: [{ type: "number" }, { type: "string", enum: ["inf"] }],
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
								"Price amount. Flat fee when feature_id is null, per-unit price when feature_id is set with usage_model.",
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
				description:
					"Free trial configuration. Set to null to remove an existing trial.",
				properties: {
					length: {
						type: "number",
						description: "Length of free trial",
					},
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
			summary: { type: "string" },
			data: { type: "object" },
			actions: { type: "array", items: { type: "object" } },
		},
	},
	execute: async (input, pillarContext) => {
		const ctx = getPillarAutumnContext();

		if (!pillarContext.confirmed) {
			const product = await ProductService.getFull({
				db: ctx.db,
				idOrInternalId: input.plan_id,
				orgId: ctx.org.id,
				env: ctx.env,
				allowNotFound: true,
			});

			const planName = input.name ?? product?.name ?? input.plan_id;
			const allFeatures = [...(input.features ?? [])] as Parameters<
				typeof formatUpdatePlanDetails
			>[0]["features"];

			return {
				confirmation_required: true,
				title: `Update plan: ${planName}`,
				message: formatUpdatePlanMessage({ planName, input }),
				details: formatUpdatePlanDetails({
					input,
					currentPlanName: product?.name ?? input.plan_id,
					features: allFeatures,
				}),
				confirm_payload: input,
			};
		}

		for (const feature of input.features ?? []) {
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

		if (input.features?.length) {
			const updatedFeatures = await FeatureService.list({
				db: ctx.db,
				orgId: ctx.org.id,
				env: ctx.env,
			});
			ctx.features = updatedFeatures;
		}

		const updates: UpdateProductV2Params = {
			...(input.name !== undefined && { name: input.name }),
			...(input.is_add_on !== undefined && { is_add_on: input.is_add_on }),
			...(input.group !== undefined && { group: input.group }),
			...(input.archived !== undefined && { archived: input.archived }),
			...(input.items !== undefined && { items: input.items }),
			...(input.free_trial !== undefined && {
				free_trial: input.free_trial,
			}),
		} as UpdateProductV2Params;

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

		const planName = input.name ?? input.plan_id;

		return {
			summary: `Updated plan ${planName}.`,
			data: { plan_id: input.plan_id, updated: true },
			actions: [
				{
					type: "open_url" as const,
					label: `View ${planName}`,
					url: getPlanDashboardUrl({
						productId: input.plan_id,
						env: ctx.env,
					}),
				},
			],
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
			summary: { type: "string" },
			data: { type: "object" },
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
			summary: `Deleted plan ${input.plan_id}.`,
			data: { plan_id: input.plan_id, deleted: true },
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
