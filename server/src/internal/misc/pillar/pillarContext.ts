import { AsyncLocalStorage } from "node:async_hooks";
import { AuthType, createdAtToVersion } from "@autumn/shared";
import { db } from "@/db/initDrizzle.js";
import type { AutumnContext } from "@/honoUtils/HonoEnv.js";
import { verifyKey } from "@/internal/dev/api-keys/apiKeyUtils.js";

export const pillarContextStore = new AsyncLocalStorage<AutumnContext>();

export const resolveOrgFromKey = async () => {
	const key = process.env.AUTUMN_PILLAR_SECRET_KEY;
	if (!key) throw new Error("AUTUMN_PILLAR_SECRET_KEY is missing");

	const { valid, data } = await verifyKey({ db, key });
	if (!valid || !data) throw new Error("Invalid AUTUMN_PILLAR_SECRET_KEY");

	return { org: data.org, features: data.features, env: data.env };
};

export const getPillarAutumnContext = (): AutumnContext => {
	const ctx = pillarContextStore.getStore();
	if (!ctx) throw new Error("No AutumnContext in current async scope");
	return ctx;
};

export const buildPillarAutumnContext = async ({
	requestId,
	logger,
}: {
	requestId: string;
	logger: AutumnContext["logger"];
}): Promise<AutumnContext> => {
	const orgData = await resolveOrgFromKey();

	return {
		org: orgData.org,
		env: orgData.env,
		features: orgData.features,
		db,
		dbGeneral: db,
		logger,
		id: requestId,
		isPublic: false,
		authType: AuthType.SecretKey,
		apiVersion: createdAtToVersion({
			createdAt: orgData.org.created_at || Date.now(),
		}),
		timestamp: Date.now(),
		expand: [],
		skipCache: false,
		extraLogs: {},
	} satisfies AutumnContext;
};
