import {
	type AttachParamsV1,
	apiFeatureToDbFeature,
	type CreateProductV2Params,
} from "@autumn/shared";
import { defineTool, Pillar } from "@pillar-ai/server";
import { z } from "zod/v4";
import { getCheckData } from "@/internal/api/check/checkUtils/getCheckData.js";
import { getV2CheckResponse } from "@/internal/api/check/checkUtils/getV2CheckResponse.js";
import { attach } from "@/internal/billing/v2/actions/attach/attach.js";
import { CusSearchService } from "@/internal/customers/CusSearchService.js";
import { CusService } from "@/internal/customers/CusService.js";
import { FeatureService } from "@/internal/features/FeatureService.js";
import { createFeature } from "@/internal/features/featureActions/createFeature.js";
import {
	OrganisationConfigurationSchema,
	type PricingConfig,
} from "@/internal/misc/pricingAgent/pricingAgentSchemas.js";
import { createProduct } from "@/internal/product/actions/createProduct.js";
import { ProductService } from "@/internal/products/ProductService.js";
import { getPillarAutumnContext } from "./pillarContext.js";

const formatPrice = ({
	amount,
	interval,
}: {
	amount: number;
	interval?: string | null;
}): string => {
	const formatted = amount % 1 === 0 ? `$${amount}` : `$${amount.toFixed(2)}`;
	if (!interval) return formatted;
	return `${formatted}/${interval}`;
};

const formatUsage = ({
	usage,
	featureId,
	features,
}: {
	usage: number | "inf";
	featureId: string;
	features: PricingConfig["features"];
}): string => {
	if (usage === "inf") return "unlimited";
	const feature = features.find((f) => f.id === featureId);
	const unit = feature?.display
		? usage === 1
			? feature.display.singular
			: feature.display.plural
		: featureId;
	return `${usage.toLocaleString()} ${unit}`;
};

const formatCreatePlanMessage = ({
	config,
}: {
	config: PricingConfig;
}): string => {
	const planCount = config.products.length;
	const featureCount = (config.features ?? []).length;
	const planWord = planCount === 1 ? "plan" : "plans";
	const featurePart =
		featureCount > 0
			? ` with ${featureCount} ${featureCount === 1 ? "feature" : "features"}`
			: "";
	return `Create ${planCount} ${planWord}${featurePart}`;
};

const formatProductDetails = ({
	product,
	features,
	prefix,
}: {
	product: PricingConfig["products"][number];
	features: PricingConfig["features"];
	prefix: string;
}): Record<string, string> => {
	const details: Record<string, string> = {};
	const items = product.items ?? [];

	if (product.is_add_on) details[`${prefix}Type`] = "Add-on";
	if (product.is_default) details[`${prefix}Type`] = "Default (free) plan";

	const flatFees = items.filter((i) => !i.feature_id && i.price != null);
	for (const fee of flatFees) {
		details[`${prefix}Base price`] = formatPrice({
			amount: fee.price!,
			interval: fee.interval,
		});
	}

	const featureItems = items.filter((i) => i.feature_id);
	for (const item of featureItems) {
		const featureId = item.feature_id!;
		const feature = (features ?? []).find((f) => f.id === featureId);
		const featureLabel = feature?.name ?? featureId;

		if (item.included_usage != null && !item.usage_model) {
			details[`${prefix}${featureLabel}`] =
				`${formatUsage({ usage: item.included_usage, featureId, features: features ?? [] })}/${item.interval ?? "mo"}`;
			continue;
		}

		if (item.usage_model && item.tiers?.length) {
			const tierParts = item.tiers.map((tier) => {
				const limit = tier.to === "inf" ? "∞" : tier.to.toLocaleString();
				return `up to ${limit}: $${tier.amount}`;
			});
			const includedPrefix =
				item.included_usage != null
					? `${formatUsage({ usage: item.included_usage, featureId, features: features ?? [] })} free, then `
					: "";
			details[`${prefix}${featureLabel}`] =
				`${includedPrefix}${tierParts.join(", ")} (${item.usage_model})`;
			continue;
		}

		if (item.usage_model && item.price != null) {
			const perUnit = item.billing_units
				? `$${item.price} per ${item.billing_units.toLocaleString()}`
				: `$${item.price} each`;
			const includedPrefix =
				item.included_usage != null
					? `${formatUsage({ usage: item.included_usage, featureId, features: features ?? [] })} free, then `
					: "";
			details[`${prefix}${featureLabel}`] =
				`${includedPrefix}${perUnit} (${item.usage_model})`;
			continue;
		}

		if (item.included_usage != null) {
			details[`${prefix}${featureLabel}`] = formatUsage({
				usage: item.included_usage,
				featureId,
				features: features ?? [],
			});
		}
	}

	if (product.free_trial) {
		const trialCardNote =
			product.free_trial.card_required === false ? " (no card required)" : "";
		details[`${prefix}Free trial`] =
			`${product.free_trial.length} ${product.free_trial.duration}(s)${trialCardNote}`;
	}

	return details;
};

const formatCreatePlanDetails = ({
	config,
}: {
	config: PricingConfig;
}): Record<string, string> => {
	const details: Record<string, string> = {};
	const multiProduct = config.products.length > 1;

	for (const product of config.products) {
		const prefix = multiProduct ? `${product.name} – ` : "";
		details[`${prefix}Plan`] = `${product.name} (${product.id})`;
		Object.assign(
			details,
			formatProductDetails({
				product,
				features: config.features,
				prefix,
			}),
		);
	}

	return details;
};

const lookupCustomer = defineTool({
	name: "lookup_customer",
	description:
		"Look up a customer by their ID to see their current plans, usage, and billing status.",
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
			found: { type: "boolean" },
			customer_id: { type: "string" },
			name: { type: "string" },
			email: { type: "string" },
			products: {
				type: "array",
				items: {
					type: "object",
					properties: {
						product_id: { type: "string" },
						product_name: { type: "string" },
						status: { type: "string" },
					},
				},
			},
		},
		required: ["found", "customer_id"],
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

		if (!customer?.customer) return { found: false, customer_id };

		return {
			found: true,
			customer_id: customer.customer.id,
			name: customer.customer.name,
			email: customer.customer.email,
			products: customer.products.map((p) => ({
				product_id: p.product.id,
				product_name: p.product.name,
				status: p.status,
			})),
		};
	},
});

const listCustomers = defineTool({
	name: "list_customers",
	description: "Search or list customers in the organization.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	input: z.object({
		search: z
			.string()
			.optional()
			.describe("Search term to filter customers by name, email, or ID"),
	}),
	inputSchema: {
		type: "object",
		properties: {
			search: {
				type: "string",
				description: "Search term to filter customers by name, email, or ID",
			},
		},
	},
	outputSchema: {
		type: "object",
		properties: {
			total: { type: "number" },
			customers: {
				type: "array",
				items: {
					type: "object",
					properties: {
						id: { type: "string" },
						name: { type: "string" },
						email: { type: "string" },
						created_at: { type: "string" },
					},
				},
			},
		},
		required: ["total", "customers"],
	},
	execute: async ({ search }) => {
		const ctx = getPillarAutumnContext();
		const { data: customers, count } = await CusSearchService.search({
			db: ctx.db,
			orgId: ctx.org.id,
			env: ctx.env,
			search: search ?? "",
			pageNumber: 1,
			pageSize: 20,
		});

		return {
			total: Number(count),
			customers: customers.map((c) => ({
				id: c.id,
				name: c.name,
				email: c.email,
				created_at: c.created_at,
			})),
		};
	},
});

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
					feature_id: price.feature_id,
					amount: price.config?.amount,
					interval: price.config?.interval,
					usage_model: price.config?.usage_model,
				})),
			})),
		};
	},
});

const checkFeatureAccess = defineTool({
	name: "check_feature_access",
	description:
		"Check if a customer has access to a specific feature and their remaining balance.",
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
	description: "Get a customer's usage/balance for a specific feature.",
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

const createPlan = defineTool({
	name: "create_plan",
	description:
		"Create a new plan/product with the given pricing configuration.",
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

		return { plans_created: results };
	},
});

const AttachToolInputSchema = z.object({
	customer_id: z
		.string()
		.describe("The ID of the customer to attach the plan to"),
	plan_id: z.string().describe("The ID of the plan to attach"),
	feature_quantities: z
		.array(
			z.object({
				feature_id: z.string(),
				quantity: z.number(),
			}),
		)
		.optional()
		.describe("Quantities for prepaid features in the plan"),
});

const attachCustomerToPlan = defineTool({
	name: "attach_customer_to_plan",
	description:
		"Attach a customer to an existing plan. Starts billing immediately.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	guidance:
		"Only use for customers who already have a payment method on file. Do NOT ask for text confirmation — call the tool directly and it will present a confirmation card.",
	input: AttachToolInputSchema,
	inputSchema: {
		type: "object",
		properties: {
			customer_id: {
				type: "string",
				description: "The ID of the customer to attach the plan to",
			},
			plan_id: {
				type: "string",
				description: "The ID of the plan to attach",
			},
			feature_quantities: {
				type: "array",
				description: "Quantities for prepaid features in the plan",
				items: {
					type: "object",
					properties: {
						feature_id: { type: "string" },
						quantity: { type: "number" },
					},
					required: ["feature_id", "quantity"],
				},
			},
		},
		required: ["customer_id", "plan_id"],
	},
	outputSchema: {
		type: "object",
		properties: {
			confirmation_required: { type: "boolean" },
			title: { type: "string" },
			message: { type: "string" },
			details: { type: "object" },
			confirm_payload: { type: "object" },
			customer_id: { type: "string" },
			plan_id: { type: "string" },
			attached: { type: "boolean" },
		},
	},
	execute: async (input, pillarContext) => {
		if (!pillarContext.confirmed) {
			const details: Record<string, string> = {
				Customer: input.customer_id,
				Plan: input.plan_id,
			};
			if (input.feature_quantities?.length) {
				for (const fq of input.feature_quantities) {
					details[fq.feature_id] = fq.quantity.toLocaleString();
				}
			}

			return {
				confirmation_required: true,
				title: `Attach customer to ${input.plan_id}`,
				message: `Attach ${input.customer_id} to ${input.plan_id}`,
				details,
				confirm_payload: input,
			};
		}

		const ctx = getPillarAutumnContext();
		const attachParams: AttachParamsV1 = {
			customer_id: input.customer_id,
			plan_id: input.plan_id,
			feature_quantities: input.feature_quantities,
			redirect_mode: "never",
		};

		await attach({
			ctx,
			params: attachParams,
			skipAutumnCheckout: true,
		});

		return {
			customer_id: input.customer_id,
			plan_id: input.plan_id,
			attached: true,
		};
	},
});

const allTools = [
	lookupCustomer,
	listCustomers,
	listPlans,
	checkFeatureAccess,
	getCustomerUsage,
	createPlan,
	attachCustomerToPlan,
];

const pillarSecret = process.env.PILLAR_SECRET;
const pillarEndpointUrl =
	process.env.PILLAR_ENDPOINT_URL ||
	(process.env.BETTER_AUTH_URL
		? `${process.env.BETTER_AUTH_URL}/pillar`
		: undefined);

export const pillar = new Pillar({
	apiKey: pillarSecret!,
	signingSecret: pillarSecret,
	endpointUrl: pillarEndpointUrl,
	baseUrl: process.env.PILLAR_BASE_URL,
	autoRegister: false,
});

/** Register tools with the local Pillar instance and Pillar Cloud. Call once at startup. */
export const initPillar = async () => {
	if (!pillarSecret) return;

	await pillar.registerTools(allTools);

	if (!pillarEndpointUrl) {
		console.warn(
			"[pillar] Could not determine endpoint URL — skipping Pillar Cloud registration. Set PILLAR_ENDPOINT_URL or BETTER_AUTH_URL.",
		);
		return;
	}

	await pillar.register();
};
