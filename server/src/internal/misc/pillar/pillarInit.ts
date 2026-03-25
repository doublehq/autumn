import { Pillar } from "@pillar-ai/server";
import { pillarSkills } from "./pillarSkills.js";
import { pricingTools } from "./tools/pricingTools.js";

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
	skills: pillarSkills,
	autoRegister: false,
});

export const initPillar = async () => {
	if (!pillarSecret) return;

	// Generic variance prevents direct assignment; the SDK handles typed tools correctly at runtime
	await pillar.registerTools(pricingTools as never);

	if (!pillarEndpointUrl) {
		console.warn(
			"[pillar] Could not determine endpoint URL — skipping Pillar Cloud registration. Set PILLAR_ENDPOINT_URL or BETTER_AUTH_URL.",
		);
		return;
	}

	await pillar.register();
};
