import { Pillar } from "@pillar-ai/server";
import { balanceTools } from "./tools/balanceTools.js";
import { billingTools } from "./tools/billingTools.js";
import { checkTools } from "./tools/checkTools.js";
import { customerTools } from "./tools/customerTools.js";
import { eventTools } from "./tools/eventTools.js";
import { featureTools } from "./tools/featureTools.js";
import { planTools } from "./tools/planTools.js";

const allTools = [
	...customerTools,
	...billingTools,
	...planTools,
	...featureTools,
	...checkTools,
	...eventTools,
	...balanceTools,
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

	await pillar.registerTools(allTools as any);

	if (!pillarEndpointUrl) {
		console.warn(
			"[pillar] Could not determine endpoint URL — skipping Pillar Cloud registration. Set PILLAR_ENDPOINT_URL or BETTER_AUTH_URL.",
		);
		return;
	}

	await pillar.register();
};
