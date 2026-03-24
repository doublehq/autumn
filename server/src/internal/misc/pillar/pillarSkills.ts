import { defineSkill } from "@pillar-ai/server";
import { skills } from "../../../../../packages/atmn/src/prompts/skills/index.js";

export const pillarSkills = skills.map((skill) =>
	defineSkill({
		name: skill.id,
		description: skill.description,
		content: skill.content,
	}),
);
