import type { AttachParamsV1 } from "@autumn/shared";
import { defineTool } from "@pillar-ai/server";
import { z } from "zod/v4";
import { attach } from "@/internal/billing/v2/actions/attach/attach.js";
import { billingActions } from "@/internal/billing/v2/actions/index.js";
import { CusService } from "@/internal/customers/CusService.js";
import { deleteCachedFullCustomer } from "@/internal/customers/cusUtils/fullCustomerCacheUtils/deleteCachedFullCustomer.js";
import { createBillingPortalSession } from "@/internal/customers/handlers/handleBillingPortal/createBillingPortalSession.js";
import { getPillarAutumnContext } from "../pillarContext.js";
import { getCustomerDashboardUrl } from "../pillarFormatUtils.js";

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
		"Attach a customer to an existing plan. Starts billing immediately. Always use lookup_customer first to verify the customer exists and list_plans or get_plan to verify the plan exists before calling this.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	guidance:
		"For paid plans, the customer must have a payment method on file — use setup_payment first if needed. Free plans do not require a payment method. Do NOT ask for text confirmation — call the tool directly and it will present a confirmation card.",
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

		await deleteCachedFullCustomer({
			customerId: input.customer_id,
			ctx,
			source: "pillar:attach",
		});

		return {
			summary: `Attached ${input.customer_id} to ${input.plan_id}.`,
			data: {
				customer_id: input.customer_id,
				plan_id: input.plan_id,
				attached: true,
			},
			actions: [
				{
					type: "open_url" as const,
					label: "View customer",
					url: getCustomerDashboardUrl({
						customerId: input.customer_id,
						env: ctx.env,
					}),
				},
			],
		};
	},
});

const updateSubscription = defineTool({
	name: "update_subscription",
	description:
		"Update an existing subscription. Use to change feature quantities, cancel a subscription, or uncancel a scheduled cancellation. Always use lookup_customer first to see which plans the customer is subscribed to, then pass the correct plan_id.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	guidance:
		"Always look up the customer first to identify their active subscriptions. If the customer has multiple plans, plan_id is required to target the right one. For cancellation, set cancel_action to 'cancel_immediately' or 'cancel_end_of_cycle'. To reverse a scheduled cancellation, use 'uncancel'. Do NOT ask for text confirmation — call the tool directly and it will present a confirmation card.",
	input: z.object({
		customer_id: z.string().describe("The customer's ID"),
		plan_id: z.string().optional().describe("The plan ID to update"),
		cancel_action: z
			.enum(["cancel_immediately", "cancel_end_of_cycle", "uncancel"])
			.optional()
			.describe("Cancel or uncancel the subscription"),
		feature_quantities: z
			.array(
				z.object({
					feature_id: z.string(),
					quantity: z.number(),
				}),
			)
			.optional()
			.describe("Updated quantities for prepaid features"),
	}),
	inputSchema: {
		type: "object",
		properties: {
			customer_id: { type: "string", description: "The customer's ID" },
			plan_id: { type: "string", description: "The plan ID to update" },
			cancel_action: {
				type: "string",
				enum: ["cancel_immediately", "cancel_end_of_cycle", "uncancel"],
				description: "Cancel or uncancel the subscription",
			},
			feature_quantities: {
				type: "array",
				description: "Updated quantities for prepaid features",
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
		required: ["customer_id"],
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
			updated: { type: "boolean" },
		},
	},
	execute: async (input, pillarContext) => {
		if (!pillarContext.confirmed) {
			const details: Record<string, string> = {
				Customer: input.customer_id,
			};
			if (input.plan_id) details.Plan = input.plan_id;
			if (input.cancel_action) details.Action = input.cancel_action;
			if (input.feature_quantities?.length) {
				for (const fq of input.feature_quantities) {
					details[fq.feature_id] = fq.quantity.toLocaleString();
				}
			}

			const action = input.cancel_action ?? "update";
			return {
				confirmation_required: true,
				title: `${action === "uncancel" ? "Uncancel" : action === "cancel_immediately" ? "Cancel immediately" : action === "cancel_end_of_cycle" ? "Cancel at end of cycle" : "Update"} subscription`,
				message: `${action} subscription for ${input.customer_id}`,
				details,
				confirm_payload: input,
			};
		}

		const ctx = getPillarAutumnContext();

		await billingActions.updateSubscription({
			ctx,
			params: {
				customer_id: input.customer_id,
				plan_id: input.plan_id,
				cancel_action: input.cancel_action,
				feature_quantities: input.feature_quantities,
			} as any,
		});

		await deleteCachedFullCustomer({
			customerId: input.customer_id,
			ctx,
			source: "pillar:updateSubscription",
		});

		const actionLabel = input.cancel_action === "cancel_immediately"
			? "Cancelled"
			: input.cancel_action === "cancel_end_of_cycle"
				? "Scheduled cancellation for"
				: input.cancel_action === "uncancel"
					? "Uncancelled subscription for"
					: "Updated subscription for";

		return {
			summary: `${actionLabel} ${input.customer_id}.`,
			data: { customer_id: input.customer_id, updated: true },
			actions: [
				{
					type: "open_url" as const,
					label: "View customer",
					url: getCustomerDashboardUrl({
						customerId: input.customer_id,
						env: ctx.env,
					}),
				},
			],
		};
	},
});

const setupPayment = defineTool({
	name: "setup_payment",
	description:
		"Create a payment setup session for a customer to add or update their payment method. Returns a URL to redirect the customer to.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	input: z.object({
		customer_id: z.string().describe("The customer's ID"),
		success_url: z
			.string()
			.optional()
			.describe("URL to redirect to after successful setup"),
	}),
	inputSchema: {
		type: "object",
		properties: {
			customer_id: { type: "string", description: "The customer's ID" },
			success_url: {
				type: "string",
				description: "URL to redirect to after successful setup",
			},
		},
		required: ["customer_id"],
	},
	outputSchema: {
		type: "object",
		properties: {
			customer_id: { type: "string" },
			url: { type: "string" },
		},
		required: ["customer_id", "url"],
	},
	execute: async ({ customer_id, success_url }) => {
		const ctx = getPillarAutumnContext();

		const result = await billingActions.setupPayment({
			ctx,
			params: {
				customer_id,
				success_url,
			} as any,
		});

		return {
			summary: `Payment setup ready for ${customer_id}.`,
			data: { customer_id: result.customer_id, url: result.url },
			actions: [
				{
					type: "open_url" as const,
					label: "Open payment setup",
					url: result.url,
				},
			],
		};
	},
});

const openCustomerPortal = defineTool({
	name: "open_customer_portal",
	description:
		"Create a Stripe billing portal session for a customer to manage their subscription, payment methods, and invoices. Returns a URL.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	input: z.object({
		customer_id: z.string().describe("The customer's ID"),
		return_url: z
			.string()
			.optional()
			.describe("URL to return to after the portal session"),
	}),
	inputSchema: {
		type: "object",
		properties: {
			customer_id: { type: "string", description: "The customer's ID" },
			return_url: {
				type: "string",
				description: "URL to return to after the portal session",
			},
		},
		required: ["customer_id"],
	},
	outputSchema: {
		type: "object",
		properties: {
			customer_id: { type: "string" },
			url: { type: "string" },
		},
		required: ["customer_id", "url"],
	},
	execute: async ({ customer_id, return_url }) => {
		const ctx = getPillarAutumnContext();

		const customer = await CusService.get({
			db: ctx.db,
			idOrInternalId: customer_id,
			orgId: ctx.org.id,
			env: ctx.env,
		});

		if (!customer) return { customer_id, url: "", error: "Customer not found" };

		const session = await createBillingPortalSession({
			ctx,
			customer,
			returnUrl: return_url,
		});

		return {
			summary: `Billing portal ready for ${customer_id}.`,
			data: { customer_id, url: session.url },
			actions: [
				{
					type: "open_url" as const,
					label: "Open billing portal",
					url: session.url,
				},
			],
		};
	},
});

export const billingTools = [
	attachCustomerToPlan,
	updateSubscription,
	setupPayment,
	openCustomerPortal,
];
