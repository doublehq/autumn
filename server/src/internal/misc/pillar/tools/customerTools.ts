import { defineTool } from "@pillar-ai/server";
import { z } from "zod/v4";
import { customerActions } from "@/internal/customers/actions/index.js";
import { CusSearchService } from "@/internal/customers/CusSearchService.js";
import { CusService } from "@/internal/customers/CusService.js";
import { getPillarAutumnContext } from "../pillarContext.js";
import { getCustomerDashboardUrl } from "../pillarFormatUtils.js";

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

		if (!customer) return { found: false, customer_id };

		return {
			found: true,
			customer_id: customer.id,
			name: customer.name,
			email: customer.email,
			products: customer.customer_products.map((customerProduct) => ({
				product_id: customerProduct.product.id,
				product_name: customerProduct.product.name,
				status: customerProduct.status,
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

const getOrCreateCustomer = defineTool({
	name: "get_or_create_customer",
	description:
		"Get an existing customer by ID, or create a new one if they don't exist. If the customer already exists, returns their current details and plans — the name and email fields are ignored for existing customers. To update an existing customer's details, use update_customer instead.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	input: z.object({
		customer_id: z.string().describe("The customer's ID"),
		name: z.string().optional().describe("Customer name"),
		email: z.string().optional().describe("Customer email address"),
	}),
	inputSchema: {
		type: "object",
		properties: {
			customer_id: { type: "string", description: "The customer's ID" },
			name: { type: "string", description: "Customer name" },
			email: { type: "string", description: "Customer email address" },
		},
		required: ["customer_id"],
	},
	outputSchema: {
		type: "object",
		properties: {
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
		required: ["customer_id"],
	},
	execute: async ({ customer_id, name, email }) => {
		const ctx = getPillarAutumnContext();

		const customerData =
			name || email ? { name: name ?? null, email: email ?? null } : undefined;

		const fullCustomer = await customerActions.createWithDefaults({
			ctx,
			customerId: customer_id,
			customerData: customerData as any,
		});

		return {
			summary: `Customer ${fullCustomer.name || fullCustomer.id} ready.`,
			data: {
				customer_id: fullCustomer.id,
				name: fullCustomer.name,
				email: fullCustomer.email,
				products: fullCustomer.customer_products.map((customerProduct) => ({
					product_id: customerProduct.product.id,
					product_name: customerProduct.product.name,
					status: customerProduct.status,
				})),
			},
			actions: [
				{
					type: "open_url" as const,
					label: "View customer",
					url: getCustomerDashboardUrl({
						customerId: fullCustomer.id!,
						env: ctx.env,
					}),
				},
			],
		};
	},
});

const updateCustomer = defineTool({
	name: "update_customer",
	description:
		"Update a customer's details such as name, email, or external ID.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	input: z.object({
		customer_id: z.string().describe("The current customer ID"),
		name: z.string().optional().describe("New customer name"),
		email: z.string().optional().describe("New customer email"),
		new_customer_id: z
			.string()
			.optional()
			.describe("New customer ID to replace the current one"),
	}),
	inputSchema: {
		type: "object",
		properties: {
			customer_id: {
				type: "string",
				description: "The current customer ID",
			},
			name: { type: "string", description: "New customer name" },
			email: { type: "string", description: "New customer email" },
			new_customer_id: {
				type: "string",
				description: "New customer ID to replace the current one",
			},
		},
		required: ["customer_id"],
	},
	outputSchema: {
		type: "object",
		properties: {
			customer_id: { type: "string" },
			updated: { type: "boolean" },
		},
		required: ["customer_id", "updated"],
	},
	execute: async ({ customer_id, name, email, new_customer_id }) => {
		const ctx = getPillarAutumnContext();

		const resultId = await customerActions.update({
			ctx,
			params: {
				customer_id,
				new_customer_id,
				name: name ?? undefined,
				email: email ?? undefined,
			} as any,
		});

		const finalId = resultId ?? customer_id;

		return {
			summary: `Updated customer ${finalId}.`,
			data: { customer_id: finalId, updated: true },
			actions: [
				{
					type: "open_url" as const,
					label: "View customer",
					url: getCustomerDashboardUrl({
						customerId: finalId,
						env: ctx.env,
					}),
				},
			],
		};
	},
});

const deleteCustomer = defineTool({
	name: "delete_customer",
	description: "Permanently delete a customer and all their subscription data.",
	toolType: "server_side",
	channelCompatibility: ["*"],
	guidance:
		"This is a destructive action. Do NOT ask for text confirmation — call the tool directly and it will present a confirmation card.",
	input: z.object({
		customer_id: z.string().describe("The customer ID to delete"),
		delete_in_stripe: z
			.boolean()
			.optional()
			.describe("Also delete the customer in Stripe (default: false)"),
	}),
	inputSchema: {
		type: "object",
		properties: {
			customer_id: {
				type: "string",
				description: "The customer ID to delete",
			},
			delete_in_stripe: {
				type: "boolean",
				description: "Also delete the customer in Stripe (default: false)",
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
			deleted: { type: "boolean" },
		},
	},
	execute: async (input, pillarContext) => {
		if (!pillarContext.confirmed) {
			return {
				confirmation_required: true,
				title: `Delete customer ${input.customer_id}`,
				message: `Permanently delete customer ${input.customer_id} and all their data`,
				details: {
					Customer: input.customer_id,
					"Delete in Stripe": input.delete_in_stripe ? "Yes" : "No",
				},
				confirm_payload: input,
			};
		}

		const ctx = getPillarAutumnContext();

		await customerActions.delete({
			ctx,
			params: {
				customer_id: input.customer_id,
				delete_in_stripe: input.delete_in_stripe ?? false,
			},
		});

		return {
			summary: `Deleted customer ${input.customer_id}.`,
			data: { customer_id: input.customer_id, deleted: true },
		};
	},
});

export const customerTools = [
	lookupCustomer,
	listCustomers,
	getOrCreateCustomer,
	updateCustomer,
	deleteCustomer,
];
