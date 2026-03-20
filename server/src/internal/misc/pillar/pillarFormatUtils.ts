import type { PricingConfig } from "@/internal/misc/pricingAgent/pricingAgentSchemas.js";

export const formatPrice = ({
	amount,
	interval,
}: {
	amount: number;
	interval?: string | null;
}): string => {
	const formatted = amount % 1 === 0 ? `$${amount}` : `$${amount.toFixed(2)}`;
	if (!interval) return formatted;
	return `${formatted}/${interval}`;
};

export const formatUsage = ({
	usage,
	featureId,
	features,
}: {
	usage: number | "inf";
	featureId: string;
	features: PricingConfig["features"];
}): string => {
	if (usage === "inf") return "unlimited";
	const feature = features.find((f) => f.id === featureId);
	const unit = feature?.display
		? usage === 1
			? feature.display.singular
			: feature.display.plural
		: featureId;
	return `${usage.toLocaleString()} ${unit}`;
};

export const formatCreatePlanMessage = ({
	config,
}: {
	config: PricingConfig;
}): string => {
	const planCount = config.products.length;
	const featureCount = (config.features ?? []).length;
	const planWord = planCount === 1 ? "plan" : "plans";
	const featurePart =
		featureCount > 0
			? ` with ${featureCount} ${featureCount === 1 ? "feature" : "features"}`
			: "";
	return `Create ${planCount} ${planWord}${featurePart}`;
};

export const formatProductDetails = ({
	product,
	features,
	prefix,
}: {
	product: PricingConfig["products"][number];
	features: PricingConfig["features"];
	prefix: string;
}): Record<string, string> => {
	const details: Record<string, string> = {};
	const items = product.items ?? [];

	if (product.is_add_on) details[`${prefix}Type`] = "Add-on";
	if (product.is_default) details[`${prefix}Type`] = "Default (free) plan";

	const flatFees = items.filter((i) => !i.feature_id && i.price != null);
	for (const fee of flatFees) {
		details[`${prefix}Base price`] = formatPrice({
			amount: fee.price!,
			interval: fee.interval,
		});
	}

	const featureItems = items.filter((i) => i.feature_id);
	for (const item of featureItems) {
		const featureId = item.feature_id!;
		const feature = (features ?? []).find((f) => f.id === featureId);
		const featureLabel = feature?.name ?? featureId;

		if (item.included_usage != null && !item.usage_model) {
			details[`${prefix}${featureLabel}`] =
				`${formatUsage({ usage: item.included_usage, featureId, features: features ?? [] })}/${item.interval ?? "mo"}`;
			continue;
		}

		if (item.usage_model && item.tiers?.length) {
			const tierParts = item.tiers.map((tier) => {
				const limit = tier.to === "inf" ? "∞" : tier.to.toLocaleString();
				return `up to ${limit}: $${tier.amount}`;
			});
			const includedPrefix =
				item.included_usage != null
					? `${formatUsage({ usage: item.included_usage, featureId, features: features ?? [] })} free, then `
					: "";
			details[`${prefix}${featureLabel}`] =
				`${includedPrefix}${tierParts.join(", ")} (${item.usage_model})`;
			continue;
		}

		if (item.usage_model && item.price != null) {
			const perUnit = item.billing_units
				? `$${item.price} per ${item.billing_units.toLocaleString()}`
				: `$${item.price} each`;
			const includedPrefix =
				item.included_usage != null
					? `${formatUsage({ usage: item.included_usage, featureId, features: features ?? [] })} free, then `
					: "";
			details[`${prefix}${featureLabel}`] =
				`${includedPrefix}${perUnit} (${item.usage_model})`;
			continue;
		}

		if (item.included_usage != null) {
			details[`${prefix}${featureLabel}`] = formatUsage({
				usage: item.included_usage,
				featureId,
				features: features ?? [],
			});
		}
	}

	if (product.free_trial) {
		const trialCardNote =
			product.free_trial.card_required === false ? " (no card required)" : "";
		details[`${prefix}Free trial`] =
			`${product.free_trial.length} ${product.free_trial.duration}(s)${trialCardNote}`;
	}

	return details;
};

export const formatCreatePlanDetails = ({
	config,
}: {
	config: PricingConfig;
}): Record<string, string> => {
	const details: Record<string, string> = {};
	const multiProduct = config.products.length > 1;

	for (const product of config.products) {
		const prefix = multiProduct ? `${product.name} – ` : "";
		details[`${prefix}Plan`] = `${product.name} (${product.id})`;
		Object.assign(
			details,
			formatProductDetails({
				product,
				features: config.features,
				prefix,
			}),
		);
	}

	return details;
};
