import { useChat } from "@ai-sdk/react";
import type { AgentPricingConfig } from "@autumn/shared";
import {
	DefaultChatTransport,
	lastAssistantMessageIsCompleteWithToolCalls,
} from "ai";
import { usePillarChatUIMessages, usePillarTool } from "@pillar-ai/react";
import {
	useCallback,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";
import type { PromptInputMessage } from "@/components/ai-elements/prompt-input";
import { useAxiosInstance } from "@/services/useAxiosInstance";
import type { PreviewOrg } from "../components/ChatInputComponents";

export interface UsePricingAgentChatOptions {
	initialConfig?: AgentPricingConfig | null;
}

const isPillarEnabled = !!import.meta.env.VITE_PILLAR_PRODUCT_KEY;

export const usePricingAgentChat = isPillarEnabled
	? usePillarPricingChat
	: useAISDKPricingChat;

function usePreviewSync({
	initialConfig,
}: {
	initialConfig?: AgentPricingConfig | null;
}) {
	const [previewOrg, setPreviewOrg] = useState<PreviewOrg | null>(null);
	const [isPreviewSyncing, setIsPreviewSyncing] = useState(false);
	const previewSetupRef = useRef<Promise<PreviewOrg | null> | null>(null);
	const syncInProgressRef = useRef(false);
	const initialSyncDoneRef = useRef(false);
	const axiosInstance = useAxiosInstance();

	const setupPreviewOrg = useCallback(async (): Promise<PreviewOrg | null> => {
		if (previewSetupRef.current) return previewSetupRef.current;

		const setupPromise = (async () => {
			try {
				console.log("[Preview] Setting up preview org...");
				const response = await fetch(
					`${import.meta.env.VITE_BACKEND_URL}/pricing-agent/preview/setup`,
					{
						method: "POST",
						credentials: "include",
						headers: {
							"x-client-type": "dashboard",
							"Content-Type": "application/json",
						},
					},
				);

				if (!response.ok) {
					const error = await response.json();
					console.error("[Preview] Setup failed:", error);
					return null;
				}

				const data = await response.json();
				const org: PreviewOrg = {
					apiKey: data.api_key,
					orgId: data.org_id,
					orgSlug: data.org_slug,
				};
				console.log("[Preview] Setup complete:", {
					orgId: org.orgId,
					orgSlug: org.orgSlug,
				});
				setPreviewOrg(org);
				return org;
			} catch (error) {
				console.error("[Preview] Setup error:", error);
				return null;
			}
		})();

		previewSetupRef.current = setupPromise;
		return setupPromise;
	}, []);

	const syncPreviewPricing = useCallback(
		async (config: AgentPricingConfig) => {
			if (syncInProgressRef.current) {
				console.log("[Preview] Sync already in progress, skipping...");
				return;
			}

			let org = previewOrg;
			if (!org) {
				org = await setupPreviewOrg();
				if (!org) {
					console.error("[Preview] Cannot sync - preview org not available");
					return;
				}
			}

			syncInProgressRef.current = true;
			setIsPreviewSyncing(true);
			try {
				console.log("[Preview] Syncing pricing config...");
				console.log("[Preview] Features:", config.features.length);
				console.log("[Preview] Products:", config.products.length);

				const response = await axiosInstance.post(
					"/pricing-agent/preview/sync",
					{
						features: config.features,
						products: config.products,
					},
				);

				console.log("[Preview] Sync complete:", response.data);
			} catch (error) {
				console.error("[Preview] Sync error:", error);
			} finally {
				syncInProgressRef.current = false;
				setIsPreviewSyncing(false);
			}
		},
		[axiosInstance, previewOrg, setupPreviewOrg],
	);

	useEffect(() => {
		if (initialConfig && !initialSyncDoneRef.current) {
			initialSyncDoneRef.current = true;
			setupPreviewOrg().then((org) => {
				if (org) syncPreviewPricing(initialConfig);
			});
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	return { previewOrg, isPreviewSyncing, setupPreviewOrg, syncPreviewPricing };
}

function useAISDKPricingChat(options?: UsePricingAgentChatOptions) {
	const [input, setInput] = useState("");
	const [hasStartedChat, setHasStartedChat] = useState(
		options?.initialConfig != null,
	);
	const [pricingConfig, setPricingConfig] = useState<AgentPricingConfig | null>(
		options?.initialConfig ?? null,
	);
	const [jsonSheetConfig, setJsonSheetConfig] =
		useState<AgentPricingConfig | null>(null);

	const { previewOrg, isPreviewSyncing, syncPreviewPricing } = usePreviewSync({
		initialConfig: options?.initialConfig,
	});

	const reactId = useId();
	const chatSessionIdRef = useRef(`pricing-chat-${reactId}-${Date.now()}`);

	const { messages, sendMessage, status, addToolOutput, setMessages } = useChat(
		{
			transport: new DefaultChatTransport({
				api: `${import.meta.env.VITE_BACKEND_URL}/pricing-agent/chat`,
				credentials: "include",
				headers: {
					"x-client-type": "dashboard",
				},
				body: {
					sessionId: chatSessionIdRef.current,
					initialConfig: options?.initialConfig ?? null,
				},
			}),

			sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls,

			onToolCall: async ({ toolCall }) => {
				if (toolCall.dynamic) return;

				if (toolCall.toolName === "build_pricing") {
					const config = toolCall.input as AgentPricingConfig;
					setPricingConfig(config);
					syncPreviewPricing(config);
					addToolOutput({
						tool: "build_pricing",
						toolCallId: toolCall.toolCallId,
						output: {
							success: true,
							productsCount: config.products.length,
							featuresCount: config.features.length,
						},
					});
				}
			},
		},
	);

	const handleSubmit = useCallback(
		(message: PromptInputMessage) => {
			if (
				(!message.text.trim() && message.files.length === 0) ||
				status !== "ready"
			)
				return;

			setHasStartedChat(true);
			sendMessage({
				text: message.text,
				files: message.files,
			});
			setInput("");
		},
		[status, sendMessage],
	);

	const handleStartNewChat = useCallback(() => {
		setHasStartedChat(false);
		setInput("");
		setPricingConfig(null);
		setMessages([]);
	}, [setMessages]);

	const isLoading = status === "streaming" || status === "submitted";

	return {
		messages,
		input,
		setInput,
		status,
		isLoading,
		hasStartedChat,
		setHasStartedChat,
		pricingConfig,
		setPricingConfig,
		previewOrg,
		isPreviewSyncing,
		jsonSheetConfig,
		setJsonSheetConfig,
		handleSubmit,
		handleStartNewChat,
	};
}

function usePillarPricingChat(options?: UsePricingAgentChatOptions) {
	const [input, setInput] = useState("");
	const [hasStartedChat, setHasStartedChat] = useState(
		options?.initialConfig != null,
	);
	const [pricingConfig, setPricingConfig] = useState<AgentPricingConfig | null>(
		options?.initialConfig ?? null,
	);
	const [jsonSheetConfig, setJsonSheetConfig] =
		useState<AgentPricingConfig | null>(null);

	const { previewOrg, isPreviewSyncing, syncPreviewPricing } = usePreviewSync({
		initialConfig: options?.initialConfig,
	});

	const {
		messages,
		sendMessage: pillarSendMessage,
		isLoading: pillarIsLoading,
		reset: pillarReset,
		uploadImage,
	} = usePillarChatUIMessages();

	usePillarTool({
		name: "build_pricing",
		description:
			"Generate the pricing configuration based on the conversation. Call this whenever you have new information about the user's pricing needs. This updates their live preview.",
		inputSchema: {
			type: "object",
			properties: {
				features: {
					type: "array",
					default: [],
					description: "Array of feature definitions",
					items: {
						type: "object",
						required: ["id", "name", "type", "display"],
						properties: {
							id: {
								type: "string",
								description:
									"Unique ID for the feature (lowercase, underscores, no spaces)",
							},
							name: {
								type: "string",
								description: "Display name for the feature",
							},
							type: {
								type: "string",
								enum: [
									"static",
									"boolean",
									"single_use",
									"continuous_use",
									"credit_system",
								],
								description:
									"Type: single_use for consumables, continuous_use for allocated resources, boolean for on/off",
							},
							display: {
								type: "object",
								required: ["singular", "plural"],
								description:
									"REQUIRED for metered features (single_use, continuous_use, credit_system). Used for display like '100 messages' or '1 seat'.",
								properties: {
									singular: {
										type: "string",
										description:
											"Singular form of the unit (e.g., 'message', 'credit', 'seat', 'API call')",
									},
									plural: {
										type: "string",
										description:
											"Plural form of the unit (e.g., 'messages', 'credits', 'seats', 'API calls')",
									},
								},
							},
							credit_schema: {
								type: "array",
								items: {
									type: "object",
									required: ["metered_feature_id", "credit_cost"],
									properties: {
										metered_feature_id: { type: "string" },
										credit_cost: { type: "number" },
									},
								},
							},
						},
					},
				},
				products: {
					type: "array",
					description: "Array of product/plan definitions with items",
					items: {
						type: "object",
						required: ["id", "name"],
						properties: {
							id: {
								type: "string",
								description: "Unique ID (lowercase, hyphens allowed)",
							},
							name: {
								type: "string",
								description: "Display name",
							},
							is_add_on: {
								type: "boolean",
								default: false,
								description:
									"Set to true if this product is an add-on or top-up (can be purchased together with other base plans).",
							},
							is_default: {
								type: "boolean",
								default: false,
								description:
									"Set to true ONLY if the items array is completely empty OR contains only items with price: null. ANY pricing items disqualifies a plan from being default.",
							},
							group: {
								type: "string",
								default: "",
								description:
									"A group to assign this plan to. Leave empty unless user is building pricing where a customer could subscribe to 2 or more types of plans at the same time.",
							},
							items: {
								type: "array",
								default: [],
								description:
									"Array of product items (flat fees, feature grants, usage-based pricing)",
								items: {
									type: "object",
									properties: {
										feature_id: {
											type: "string",
											description:
												"Feature ID this item relates to. Omit or leave empty for standalone flat-fee price items (e.g., subscription base price).",
										},
									included_usage: {
										oneOf: [
											{ type: "number" },
											{ type: "string", enum: ["inf"] },
										],
										description:
											'Usage granted to the customer. Use without price for free allocations. Use with usage_model and price for metered pricing. Use "inf" for unlimited.',
									},
										interval: {
											type: "string",
											enum: [
												"minute",
												"hour",
												"day",
												"week",
												"month",
												"quarter",
												"semi_annual",
												"year",
											],
											description: "Reset/billing interval",
										},
										price: {
											type: "number",
											description:
												"Price amount. When feature_id is null, this is a standalone flat fee. When feature_id is set with usage_model, this is the per-unit price.",
										},
										tiers: {
											type: "array",
											description:
												"Tiered pricing structure. Use instead of price for volume-based pricing.",
											items: {
												type: "object",
												required: ["to", "amount"],
												properties: {
													to: {
														oneOf: [
															{ type: "number" },
															{ type: "string", enum: ["inf"] },
														],
														description:
															'The upper limit of this tier (use "inf" for unlimited)',
													},
													amount: {
														type: "number",
														description:
															"The price per unit for this tier",
													},
												},
											},
										},
										usage_model: {
											type: "string",
											enum: ["prepaid", "pay_per_use"],
											description:
												"prepaid or pay_per_use. Required when pricing per unit of usage.",
										},
										billing_units: {
											type: "number",
											description:
												"Units per price (e.g., $1 per 30 credits)",
										},
									},
								},
							},
							free_trial: {
								type: "object",
								required: ["length", "duration"],
								properties: {
									length: {
										type: "number",
										description: "Length of free trial",
									},
									duration: {
										type: "string",
										enum: ["day", "month", "year"],
										description: "Unit: day, month, or year",
									},
									unique_fingerprint: {
										type: "boolean",
										default: false,
									},
									card_required: {
										type: "boolean",
										default: true,
									},
								},
							},
						},
					},
				},
			},
			required: ["products"],
		},
		outputSchema: {
			type: "object",
			properties: {
				content: {
					type: "array",
					items: {
						type: "object",
						properties: {
							type: { type: "string" },
							text: { type: "string" },
						},
					},
				},
			},
		},
		execute: async (input: Record<string, unknown>) => {
			const config = input as unknown as AgentPricingConfig;
			setPricingConfig(config);
			syncPreviewPricing(config);
			return {
				content: [
					{
						type: "text",
						text: `Generated ${config.products?.length ?? 0} product(s) and ${config.features?.length ?? 0} feature(s)`,
					},
				],
			};
		},
	});

	const status = pillarIsLoading ? "streaming" : "ready";

	const handleSubmit = useCallback(
		async (message: PromptInputMessage) => {
			if (
				(!message.text.trim() && message.files.length === 0) ||
				pillarIsLoading
			)
				return;

			setHasStartedChat(true);

			let images: Array<{ url: string; detail?: "low" | "high" }> | undefined;
			if (message.files.length > 0) {
				const uploaded = await Promise.all(
					message.files
						.filter((f) => f.mediaType?.startsWith("image/") && f.url)
						.map(async (f) => {
							if (f.url.startsWith("data:")) {
								const blob = await fetch(f.url).then((r) => r.blob());
								const file = new File([blob], "image.png", {
									type: f.mediaType || "image/png",
								});
								const result = await uploadImage(file);
								return { url: result.url };
							}
							return { url: f.url };
						}),
				);
				if (uploaded.length > 0) images = uploaded;
			}

			await pillarSendMessage(message.text, { images });
			setInput("");
		},
		[pillarIsLoading, pillarSendMessage, uploadImage],
	);

	const handleStartNewChat = useCallback(() => {
		setHasStartedChat(false);
		setInput("");
		setPricingConfig(null);
		pillarReset();
	}, [pillarReset]);

	return {
		messages,
		input,
		setInput,
		status,
		isLoading: pillarIsLoading,
		hasStartedChat,
		setHasStartedChat,
		pricingConfig,
		setPricingConfig,
		previewOrg,
		isPreviewSyncing,
		jsonSheetConfig,
		setJsonSheetConfig,
		handleSubmit,
		handleStartNewChat,
	};
}
