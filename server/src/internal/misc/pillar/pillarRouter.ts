import { Hono } from "hono";
import type { HonoEnv } from "@/honoUtils/HonoEnv.js";
import { pillar } from "./pillarInit.js";

export const pillarRouter = new Hono<HonoEnv>();

pillarRouter.post("/", pillar.honoHandler());
