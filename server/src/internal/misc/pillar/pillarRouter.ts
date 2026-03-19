import { Hono } from "hono";
import type { HonoEnv } from "@/honoUtils/HonoEnv.js";
import {
	buildPillarAutumnContext,
	pillarContextStore,
} from "./pillarContext.js";
import { pillar } from "./pillarTools.js";

export const pillarRouter = new Hono<HonoEnv>();

pillarRouter.post("/", async (c) => {
	const { logger } = c.get("ctx");

	const autumnContext = await buildPillarAutumnContext({
		requestId: c.get("ctx").id,
		logger,
	});

	return pillarContextStore.run(autumnContext, () => pillar.honoHandler()(c));
});
