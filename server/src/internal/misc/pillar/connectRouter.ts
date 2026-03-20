import { Hono } from "hono";
import { z } from "zod/v4";
import { createRoute } from "@/honoMiddlewares/routeHandler.js";
import type { HonoEnv } from "@/honoUtils/HonoEnv.js";

export const pillarConnectRouter = new Hono<HonoEnv>();

const ConfirmLinkSchema = z.object({
	code: z.string().min(1),
});

pillarConnectRouter.post(
	"/confirm",
	...createRoute({
		body: ConfirmLinkSchema,
		handler: async (c) => {
			const { code } = c.req.valid("json");
			const ctx = c.get("ctx");

			const userId = ctx.userId;
			if (!userId) {
				return c.json({ error: "Not authenticated" }, 401);
			}

			const pillarBaseUrl = process.env.PILLAR_BASE_URL;
			const pillarProductKey =
				process.env.PILLAR_PRODUCT_KEY ||
				process.env.VITE_PILLAR_PRODUCT_KEY;

			if (!pillarBaseUrl) {
				console.error("PILLAR_BASE_URL not configured");
				return c.json({ error: "Pillar not configured" }, 500);
			}

			try {
				const resp = await fetch(
					`${pillarBaseUrl}/api/public/identity/link-confirm/`,
					{
						method: "POST",
						headers: {
							"Content-Type": "application/json",
							...(pillarProductKey
								? { "x-customer-id": pillarProductKey }
								: {}),
						},
						body: JSON.stringify({
							code,
							external_user_id: userId,
						}),
					},
				);

				const data = await resp.json();

				if (!resp.ok) {
					return c.json(
						{
							error: data.error || "link_failed",
							message: data.message || "Failed to link account.",
						},
						resp.status as 400,
					);
				}

				return c.json({ success: true, mapping: data.mapping });
			} catch (error) {
				console.error("Failed to confirm Pillar link:", error);
				return c.json({ error: "Failed to connect to Pillar" }, 500);
			}
		},
	}),
);
