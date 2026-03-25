import { Pillar } from "@pillar-ai/server";
import { pillarSkills } from "./pillarSkills.js";

const pillarSecret = process.env.PILLAR_SECRET;

export const pillar = new Pillar({
	apiKey: pillarSecret!,
	skills: pillarSkills,
	autoRegister: false,
});

export const initPillar = async () => {
	if (!pillarSecret) return;
	await pillar.register();
};
