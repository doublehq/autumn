import { defineTool } from "@pillar-ai/server";
import {
	OrganisationConfigurationSchema,
	type PricingConfig,
} from "../../pricingAgent/pricingAgentSchemas.js";

const buildPricing = defineTool({
	name: "build_pricing",
	description:
		"Generate the pricing configuration based on the conversation. Call this whenever you have new information about the user's pricing needs, even if partial. This updates their live preview.",
	toolType: "client_side",
	channelCompatibility: ["*"],
	input: OrganisationConfigurationSchema,
	guidance:
		"Call this tool EVERY time the user provides any information about their pricing, features, or products. Even partial information should trigger a call with your best interpretation. The result is rendered as a live preview on the client.",
	execute: async (input: PricingConfig) => {
		return {
			success: true,
			productsCount: input.products.length,
			featuresCount: input.features.length,
			products: input.products,
			features: input.features,
		};
	},
});

export const pricingTools = [buildPricing];
