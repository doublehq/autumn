import { PillarProvider } from "@pillar-ai/react";
import type { ReactNode } from "react";

export function PillarHeadlessProvider({ children }: { children: ReactNode }) {
	const productKey = import.meta.env.VITE_PILLAR_PRODUCT_KEY as
		| string
		| undefined;
	if (!productKey) return <>{children}</>;

	return (
		<PillarProvider
			productKey={productKey}
			config={{
				apiBaseUrl: import.meta.env.VITE_PILLAR_API_URL || undefined,
				panel: { enabled: false },
				edgeTrigger: { enabled: false },
				mobileTrigger: { enabled: false },
			}}
		>
			{children}
		</PillarProvider>
	);
}
